let currentProjectId = null;
const syncLeadToStorage = (lead) => {
    if (!currentProjectId) return;
    chrome.storage.local.get([`project_leads_${currentProjectId}`], (res) => {
        let leads = res[`project_leads_${currentProjectId}`] || [];
        let index = leads.findIndex(l => l.name === lead.name);
        if (index > -1) leads[index] = lead;
        else leads.push(lead);
        chrome.storage.local.set({ [`project_leads_${currentProjectId}`]: leads });
    });
};

document.addEventListener('DOMContentLoaded', () => {
  const generateBtn = document.getElementById('generateBtn');
  const scrapeMapsBtn = document.getElementById('scrapeMapsBtn');
  
  const businessNameInput = document.getElementById('businessName');
  const industryInput = document.getElementById('industry');
  const issuesInput = document.getElementById('issues');
  
  const maxCrawlPagesInput = document.getElementById('maxCrawlPages');

  const auditUrl = document.getElementById('auditUrl');
  const runAuditBtn = document.getElementById('runAuditBtn');
  const auditResults = document.getElementById('auditResults');
  const auditScoreTag = document.getElementById('auditScoreTag');
  const auditContacts = document.getElementById('auditContacts');
  const auditIssuesList = document.getElementById('auditIssuesList');

  const loadingIndicator = document.getElementById('loading');
  const errorBox = document.getElementById('error');
  
  const resultsContainer = document.getElementById('results');
  const pitchResults = document.getElementById('pitchResults');
  const reportResults = document.getElementById('reportResults');
  
  const scrapeResultsContainer = document.getElementById('scrapeResults');
  const businessesTableBody = document.querySelector('#businessesTable tbody');

  // --- QUEUE PROCESSOR & PROXY CONFIG ---
  class QueueManager {
      constructor() {
          this.queue = [];
          this.active = 0;
          this.completed = 0;
          this.failedRows = [];
          this.maxConcurrency = Math.min(navigator.hardwareConcurrency || 4, 20);
          this.isPaused = false;
          this.wasActive = false;
          
          this.uiSection = document.getElementById('queueStatusSection');
          this.uiProgressText = document.getElementById('queueProgressText');
          this.uiProgressBar = document.getElementById('queueProgressBar');
          this.failedSection = document.getElementById('failedLeadsSection');
          this.failedList = document.getElementById('failedLeadsList');
          this.failedCount = document.getElementById('failedLeadsCount');
          
          this.perfWarningUI = document.getElementById('perfWarningText');
          this.resumeBtn = document.getElementById('resumeQueueBtn');

          document.getElementById('retryFailedBtn').addEventListener('click', () => this.retryFailed());
          
          if (this.resumeBtn) {
              this.resumeBtn.addEventListener('click', () => {
                  this.isPaused = false;
                  if (this.perfWarningUI) this.perfWarningUI.classList.add('hidden');
                  this.resumeBtn.classList.add('hidden');
                  this.start();
              });
          }
          
          this.monitorPerformance();
      }

      monitorPerformance() {
          let lastTick = performance.now();
          setInterval(() => {
              if (this.queue.length === 0 && this.active === 0) {
                 lastTick = performance.now();
                 return;
              }
              let now = performance.now();
              let diff = now - lastTick;
              lastTick = now;
              
              if (diff > 3000 && !this.isPaused && this.active > 1) {
                  this.isPaused = true;
                  if (this.perfWarningUI) this.perfWarningUI.classList.remove('hidden');
                  if (this.resumeBtn) this.resumeBtn.classList.remove('hidden');
                  console.warn("System memory/CPU under pressure. Paused queue extraction.");
              }
          }, 1000);
      }
      
      playAlert() {
          try {
             let ctx = new (window.AudioContext || window.webkitAudioContext)();
             let osc = ctx.createOscillator();
             let gain = ctx.createGain();
             osc.type = 'sine';
             osc.frequency.setValueAtTime(880, ctx.currentTime);
             osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);
             gain.gain.setValueAtTime(0.1, ctx.currentTime);
             gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.3);
             osc.connect(gain);
             gain.connect(ctx.destination);
             osc.start();
             osc.stop(ctx.currentTime + 0.3);
          } catch(e) {}
      }
      
      showDesktopAlert() {
          try {
              if (window.Notification && Notification.permission !== "denied") {
                  Notification.requestPermission().then(p => {
                      if (p === "granted") {
                          new Notification("Scraping Complete", {
                              body: `Successfully processed ${this.completed} leads.`,
                          });
                      }
                  });
              } else if (chrome && chrome.notifications) {
                  chrome.notifications.create({
                      type: 'basic',
                      iconUrl: 'icon-128.png',
                      title: 'Scraping Complete',
                      message: `Successfully processed ${this.completed} leads.`
                  });
              }
          } catch(e) {}
      }
      
      enqueue(taskFn, leadName, retryCb) {
          this.queue.push({ taskFn, leadName, retryCb });
          this.updateUI();
          this.start();
      }
      
      start() {
          if (this.isPaused) return;

          if (this.queue.length > 0 || this.active > 0) {
              this.uiSection.classList.remove('hidden');
              this.wasActive = true;
          }

          while (this.active < this.maxConcurrency && this.queue.length > 0 && !this.isPaused) {
              const task = this.queue.shift();
              this.active++;
              this.updateUI();
              
              task.taskFn().then(() => {
                  this.active--;
                  this.completed++;
                  this.updateUI();
                  this.start();
              }).catch((err) => {
                  this.active--;
                  this.addFailed(task);
                  this.updateUI();
                  this.start();
              });
          }
          
          if (this.queue.length === 0 && this.active === 0) {
             if (this.wasActive) {
                this.wasActive = false;
                this.playAlert();
                this.showDesktopAlert();
             }
             setTimeout(() => { if(this.queue.length===0 && this.active===0) this.uiSection.classList.add('hidden'); }, 3000);
          }
      }
      
      updateUI() {
          let total = this.completed + this.queue.length + this.active;
          if (total === 0) return;
          this.uiProgressText.textContent = `${this.completed} / ${total} (Active: ${this.active}, Max: ${this.maxConcurrency})`;
          let pct = (this.completed / total) * 100;
          this.uiProgressBar.style.width = pct + '%';
      }
      
      addFailed(task) {
          this.failedSection.classList.remove('hidden');
          this.failedRows.push(task);
          this.failedCount.textContent = this.failedRows.length;
          
          let li = document.createElement('li');
          li.textContent = `${task.leadName} - Failed extraction.`;
          this.failedList.appendChild(li);
      }
      
      retryFailed() {
          let tasks = [...this.failedRows];
          this.failedRows = [];
          this.failedList.innerHTML = '';
          this.failedSection.classList.add('hidden');
          this.failedCount.textContent = '0';
          
          tasks.forEach(t => {
              if(t.retryCb) t.retryCb(); 
              this.enqueue(t.taskFn, t.leadName, t.retryCb);
          });
      }
  }

  window.leadQueue = new QueueManager();

  // --- OLLAMA AI ENGINE LOGIC ---
  const checkOllamaBtn = document.getElementById('checkOllamaBtn');
  const ollamaStatusText = document.getElementById('ollamaStatusText');
  const enableOllamaBtn = document.getElementById('enableOllamaBtn');

  if (checkOllamaBtn) {
      checkOllamaBtn.addEventListener('click', () => {
          checkOllamaBtn.textContent = 'Checking...';
          checkOllamaBtn.disabled = true;
          ollamaStatusText.textContent = 'Status: Testing connection...';
          ollamaStatusText.style.color = '#9ca3af';
          enableOllamaBtn.classList.add('hidden');
          
          chrome.runtime.sendMessage({ action: 'testOllama' }, (response) => {
              checkOllamaBtn.textContent = 'Check Connection';
              checkOllamaBtn.disabled = false;
              
              if (response && response.success && response.tags) {
                  let hasLlama = response.tags.some(model => model.name && model.name.includes('llama3:8b'));
                  if (hasLlama) {
                      ollamaStatusText.textContent = 'Status: Connected & Ready (llama3:8b found)';
                      ollamaStatusText.style.color = '#10b981';
                  } else {
                      ollamaStatusText.textContent = 'Status: Connected, but llama3:8b is NOT installed! Please pull it.';
                      ollamaStatusText.style.color = '#f59e0b';
                      enableOllamaBtn.classList.remove('hidden');
                      enableOllamaBtn.textContent = 'How to Install Models';
                  }
              } else {
                  ollamaStatusText.textContent = 'Status: Offline (' + (response ? response.error : 'Network Error') + ')';
                  ollamaStatusText.style.color = '#ef4444';
                  enableOllamaBtn.classList.remove('hidden');
                  enableOllamaBtn.textContent = 'Enable Ollama';
              }
          });
      });

      enableOllamaBtn.addEventListener('click', () => {
          if (enableOllamaBtn.textContent.includes('Enable')) {
              alert("Chrome Extensions cannot silently start background desktop applications globally for your security.\n\nTo Enable Ollama:\n1. Press your Windows Key\n2. Type 'Ollama' and press Enter\n3. Wait 5 seconds, then click 'Check Connection' again here.");
          } else {
              alert("To install the model:\n1. Open Command Prompt or PowerShell\n2. Type 'ollama run llama3:8b'\n3. Wait for the model download to strictly complete");
          }
      });
  }

  // PROXY LOGIC
  const connectProxyBtn = document.getElementById('connectProxyBtn');
  const disconnectProxyBtn = document.getElementById('disconnectProxyBtn');
  const proxyTestStatus = document.getElementById('proxyTestStatus');

  chrome.storage.local.get(['saved_proxy'], (res) => {
      if (res.saved_proxy) {
          document.getElementById('proxyScheme').value = res.saved_proxy.scheme || 'http';
          document.getElementById('proxyHost').value = res.saved_proxy.host || '';
          document.getElementById('proxyPort').value = res.saved_proxy.port || '';
          document.getElementById('proxyUser').value = res.saved_proxy.username || '';
          document.getElementById('proxyPass').value = res.saved_proxy.password || '';
          if (res.saved_proxy.active) enableProxyMode(res.saved_proxy);
      }
  });

  const getProxyConfig = () => {
      return {
          scheme: document.getElementById('proxyScheme').value,
          host: document.getElementById('proxyHost').value.trim(),
          port: parseInt(document.getElementById('proxyPort').value),
          username: document.getElementById('proxyUser').value.trim(),
          password: document.getElementById('proxyPass').value.trim()
      };
  };

  const enableProxyMode = (cfg) => {
      cfg.active = true;
      chrome.storage.local.set({ saved_proxy: cfg });
      chrome.runtime.sendMessage({ action: 'setProxy', config: cfg }, (res) => {
          if(res && res.success) {
              proxyTestStatus.textContent = 'Status: Proxy Active';
              proxyTestStatus.style.color = '#10b981';
              connectProxyBtn.classList.add('hidden');
              disconnectProxyBtn.classList.remove('hidden');
          } else {
              proxyTestStatus.textContent = 'Status: Failed to set (' + (res ? res.error : 'Unknown') + ')';
              proxyTestStatus.style.color = '#ef4444';
          }
      });
  };

  connectProxyBtn.addEventListener('click', () => {
      let cfg = getProxyConfig();
      if (!cfg.host || !cfg.port) {
          proxyTestStatus.textContent = 'Error: Host and Port required';
          proxyTestStatus.style.color = '#ef4444';
          return;
      }
      proxyTestStatus.textContent = 'Status: Connecting...';
      enableProxyMode(cfg);
  });

  disconnectProxyBtn.addEventListener('click', () => {
      chrome.runtime.sendMessage({ action: 'clearProxy' }, () => {
          proxyTestStatus.textContent = 'Status: Native IP (Direct)';
          proxyTestStatus.style.color = '#9ca3af';
          connectProxyBtn.classList.remove('hidden');
          disconnectProxyBtn.classList.add('hidden');
          let cfg = getProxyConfig();
          cfg.active = false;
          chrome.storage.local.set({ saved_proxy: cfg });
      });
  });

  // --- PROJECT SYSTEM LOGIC ---
  const dashboardView = document.getElementById('dashboardView');
  const projectDetailView = document.getElementById('projectDetailView');
  const newProjectName = document.getElementById('newProjectName');
  const newProjectKeyword = document.getElementById('newProjectKeyword');
  const newProjectCity = document.getElementById('newProjectCity');
  const newProjectCountry = document.getElementById('newProjectCountry');
  const createProjectBtn = document.getElementById('createProjectBtn');
  const projectsList = document.getElementById('projectsList');
  const backToDashBtn = document.getElementById('backToDashBtn');
  const activeProjectTitle = document.getElementById('activeProjectTitle');

  const loadProjects = () => {
      chrome.storage.local.get(['scrapper_projects'], (res) => {
          let projects = res.scrapper_projects || [];
          projectsList.innerHTML = '';
          if (projects.length === 0) {
              projectsList.innerHTML = '<div style="color: #9ca3af; font-size: 0.85rem; text-align: center;">No projects found. Create one above!</div>';
              return;
          }
          
          projects.slice().reverse().forEach(p => {
              const card = document.createElement('div');
              card.style.padding = '12px';
              card.style.backgroundColor = '#1f2937';
              card.style.border = '1px solid #374151';
              card.style.borderRadius = '8px';
              card.style.cursor = 'pointer';
              card.style.display = 'flex';
              card.style.justifyContent = 'space-between';
              card.style.alignItems = 'center';
              
              const info = document.createElement('div');
              info.innerHTML = `
                <div style="font-weight: 600; color: #f3f4f6;">${p.name}</div>
                <div style="font-size: 0.75rem; color: #9ca3af; margin-top: 4px;">${p.keyword} &bull; ${p.city}, ${p.country}</div>
              `;
              
              const btnContainer = document.createElement('div');
              btnContainer.style.display = 'flex';
              btnContainer.style.gap = '8px';
              
              const deleteBtn = document.createElement('button');
              deleteBtn.textContent = 'Delete';
              deleteBtn.style.width = 'auto';
              deleteBtn.style.padding = '6px 12px';
              deleteBtn.style.fontSize = '0.8rem';
              deleteBtn.style.backgroundColor = '#ef4444';
              deleteBtn.style.color = 'white';
              
              deleteBtn.addEventListener('click', (e) => {
                  e.stopPropagation();
                  if (confirm('Are you sure you want to delete this project and all its scraped leads?')) {
                      chrome.storage.local.get(['scrapper_projects'], (res) => {
                          const pjs = res.scrapper_projects || [];
                          const updated = pjs.filter(proj => proj.id !== p.id);
                          chrome.storage.local.set({ scrapper_projects: updated }, () => {
                              chrome.storage.local.remove(`project_leads_${p.id}`);
                              loadProjects();
                          });
                      });
                  }
              });

              const openBtn = document.createElement('button');
              openBtn.textContent = 'Open Project';
              openBtn.style.width = 'auto';
              openBtn.style.padding = '6px 12px';
              openBtn.style.fontSize = '0.8rem';
              openBtn.style.backgroundColor = '#3b82f6';
              
              btnContainer.appendChild(deleteBtn);
              btnContainer.appendChild(openBtn);

              card.appendChild(info);
              card.appendChild(btnContainer);
              
              card.addEventListener('click', () => openProject(p));
              projectsList.appendChild(card);
          });
      });
  };

  createProjectBtn.addEventListener('click', async () => {
      const name = newProjectName.value.trim();
      const keyword = newProjectKeyword.value.trim();
      const city = newProjectCity.value.trim();
      const country = newProjectCountry.value.trim();
      
      if (!name || !keyword || !city) {
          alert('Please fill out Name, Keyword, and City.');
          return;
      }
      
      createProjectBtn.disabled = true;
      createProjectBtn.textContent = 'Automating...';
      
      const newProj = {
          id: Date.now().toString(),
          name, keyword, city, country,
          createdAt: Date.now()
      };
      
      let projects = await new Promise(res => chrome.storage.local.get(['scrapper_projects'], r => res(r.scrapper_projects || [])));
      projects.push(newProj);
      await new Promise(res => chrome.storage.local.set({ scrapper_projects: projects }, res));
      
      newProjectName.value = '';
      newProjectKeyword.value = '';
      newProjectCity.value = '';
      newProjectCountry.value = '';
      createProjectBtn.disabled = false;
      createProjectBtn.textContent = 'Create Project';
      
      loadProjects();
      await runProjectScrape(newProj);
  });

  const restartSearchBtn = document.getElementById('restartSearchBtn');
  restartSearchBtn.addEventListener('click', async () => {
       if (!currentProjectId) return;
       chrome.storage.local.get(['scrapper_projects'], async (res) => {
            const projects = res.scrapper_projects || [];
            const proj = projects.find(p => p.id === currentProjectId);
            if (proj) {
                 restartSearchBtn.disabled = true;
                 restartSearchBtn.textContent = 'Restarting...';
                 await runProjectScrape(proj);
                 restartSearchBtn.disabled = false;
                 restartSearchBtn.textContent = 'Restart Search';
            }
       });
  });

  async function runProjectScrape(proj) {
      const overlay = document.getElementById('automationOverlay');
      const statusLog = document.getElementById('automationStatusLog');
      overlay.classList.remove('hidden');
      
      try {
         let query = encodeURIComponent(`${proj.keyword} in ${proj.city} ${proj.country}`);
         let mapsUrl = `https://www.google.com/maps/search/${query}`;
         
         statusLog.textContent = `Connecting to Background Map Interface...`;
         currentProjectId = proj.id;
         
         let newTab = await new Promise(res => chrome.tabs.create({ url: mapsUrl, active: false }, res));
         
         statusLog.textContent = 'Awaiting map render and structural parsing...';
         await new Promise(res => {
            const listener = (tabId, info) => {
               if (tabId === newTab.id && info.status === 'complete') {
                   chrome.tabs.onUpdated.removeListener(listener);
                   setTimeout(res, 2500);
               }
            };
            chrome.tabs.onUpdated.addListener(listener);
         });
         
         statusLog.textContent = 'Injecting extraction payloads into shadow tab... (This takes a few seconds)';
         
         const progressListener = (req) => {
             if (req.action === 'scrapeProgress') {
                 statusLog.innerHTML = `Extracting map markers... <br><br><span style="color:#10b981; font-weight:bold; font-size:1.1rem;">${req.name}</span><br><br><span style="color:#e2e8f0; font-size:1.5rem; font-weight:800;">${req.count} <span style="font-size:1rem; color:#64748b; font-weight:normal;">/ ${req.max}</span></span>`;
             }
         };
         chrome.runtime.onMessage.addListener(progressListener);

         const injectionResults = await chrome.scripting.executeScript({
            target: { tabId: newTab.id },
            world: "MAIN",
            func: scrapeGoogleMapsData,
         });
         
         chrome.runtime.onMessage.removeListener(progressListener);

         const data = injectionResults[0]?.result;
         
         statusLog.textContent = 'Terminating connection...';
         await chrome.tabs.remove(newTab.id);
         
         if (!data || data.error) {
            throw new Error(data ? data.error : 'No extraction data resolved');
         }

         statusLog.textContent = 'Hydrating isolated UI components...';
         
         let leads = [];
         data.businesses.forEach(b => {
             leads.push(b);
         });
         await new Promise(res => chrome.storage.local.set({ [`project_leads_${currentProjectId}`]: leads }, res));
         
      } catch(err) {
         alert('Automation Error: ' + err.message);
      } finally {
         overlay.classList.add('hidden');
         openProject(proj);
      }
  }

  backToDashBtn.addEventListener('click', () => {
      currentProjectId = null;
      projectDetailView.classList.add('hidden');
      dashboardView.classList.remove('hidden');
  });

  const filterNoWebsite = document.getElementById('filterNoWebsite');
  const filterLowScore = document.getElementById('filterLowScore');
  const filterNoSocial = document.getElementById('filterNoSocial');
  const sortConfig = document.getElementById('sortConfig');

  const applyFiltersAndRender = () => {
      businessesTableBody.innerHTML = '';
      let leads = [...(window.activeProjectLeads || [])];
      
      if (filterNoWebsite && filterNoWebsite.checked) {
          leads = leads.filter(b => !b.website || !b.website.startsWith('http'));
      }
      if (filterLowScore && filterLowScore.checked) {
          leads = leads.filter(b => {
               if (!b.auditScoreHTML) return false;
               let match = b.auditScoreHTML.match(/>(\d+)\s*\/\s*100/i);
               return match ? parseInt(match[1]) < 50 : false;
          });
      }
      if (filterNoSocial && filterNoSocial.checked) {
          leads = leads.filter(b => (!b.socialsHTML || b.socialsHTML.includes('-')) && !b.socialsHTML.includes('<a'));
      }

      let sortVal = sortConfig ? sortConfig.value : 'default';
      if (sortVal === 'score_asc') {
          leads.sort((a,b) => {
               const getScore = h => {
                   if (!h) return 999;
                   let m = h.match(/>(\d+)\s*\/\s*100/i);
                   return m ? parseInt(m[1]) : 999;
               };
               return getScore(a.auditScoreHTML) - getScore(b.auditScoreHTML);
          });
      } else if (sortVal === 'reviews_desc') {
          leads.sort((a,b) => {
               const getRev = s => {
                   let r = String(s||'');
                   if (r.toLowerCase().includes('k')) return parseFloat(r.replace(/k/i,'')) * 1000;
                   return parseInt(r.replace(/[^\d]/g, ''), 10) || 0;
               };
               return getRev(b.reviews) - getRev(a.reviews);
          });
      }

      if (leads.length === 0) {
          businessesTableBody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#6b7280; padding:20px;">No leads matched these filters.</td></tr>';
      } else {
          leads.forEach(b => renderLeadRow(b, !b.auditScoreHTML));
      }
  };

  if (filterNoWebsite) filterNoWebsite.addEventListener('change', applyFiltersAndRender);
  if (filterLowScore) filterLowScore.addEventListener('change', applyFiltersAndRender);
  if (filterNoSocial) filterNoSocial.addEventListener('change', applyFiltersAndRender);
  if (sortConfig) sortConfig.addEventListener('change', applyFiltersAndRender);

  // --- NEW: Custom Language Dropdown Logic ---
  const langBtn = document.getElementById('reportLangBtn');
  const langMenu = document.getElementById('reportLangMenu');
  const langSearch = document.getElementById('reportLangSearch');
  const langOptionsWrapper = document.getElementById('reportLangOptionsWrapper');
  const langDisplay = document.getElementById('reportLangDisplay');
  
  const SUPPORTED_LANGS = ['English (US)', 'German', 'Italian', 'French', 'Spanish', 'Portuguese', 'Dutch', 'Polish', 'Turkish'];
  window.currentReportLang = 'English (US)';
  
  const populateLangs = (filter = '') => {
      if(!langOptionsWrapper) return;
      langOptionsWrapper.innerHTML = '';
      let f = filter.toLowerCase();
      SUPPORTED_LANGS.forEach(l => {
          if (l.toLowerCase().includes(f)) {
              let opt = document.createElement('div');
              opt.textContent = l;
              opt.style.padding = '8px 12px';
              opt.style.fontSize = '0.85rem';
              opt.style.color = '#d1d5db';
              opt.style.cursor = 'pointer';
              opt.style.borderBottom = '1px solid #374151';
              opt.addEventListener('mouseover', () => opt.style.backgroundColor = '#374151');
              opt.addEventListener('mouseout', () => opt.style.backgroundColor = 'transparent');
              opt.addEventListener('click', () => {
                  window.currentReportLang = l;
                  if(langDisplay) langDisplay.textContent = l;
                  if(langMenu) langMenu.classList.add('hidden');
                  if (currentProjectId) {
                      chrome.storage.local.set({ [`report_lang_${currentProjectId}`]: l });
                  }
              });
              langOptionsWrapper.appendChild(opt);
          }
      });
  };
  
  if (langBtn) {
      langBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          langMenu.classList.toggle('hidden');
          if (!langMenu.classList.contains('hidden')) {
              if(langSearch) langSearch.value = '';
              populateLangs();
              if(langSearch) langSearch.focus();
          }
      });
      if(langSearch) {
          langSearch.addEventListener('input', (e) => populateLangs(e.target.value));
          langSearch.addEventListener('click', (e) => e.stopPropagation());
      }
      document.addEventListener('click', () => {
          if(langMenu) langMenu.classList.add('hidden');
      });
  }

  const openProject = (p) => {
      currentProjectId = p.id;
      activeProjectTitle.textContent = p.name;
      dashboardView.classList.add('hidden');
      projectDetailView.classList.remove('hidden');
      
      businessesTableBody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#9ca3af;">Loading saved leads...</td></tr>';
      
      chrome.storage.local.get([`project_leads_${p.id}`, `report_lang_${p.id}`], (res) => {
          window.activeProjectLeads = res[`project_leads_${p.id}`] || [];
          if (filterNoWebsite) filterNoWebsite.checked = false;
          if (filterLowScore) filterLowScore.checked = false;
          if (filterNoSocial) filterNoSocial.checked = false;
          if (sortConfig) sortConfig.value = 'default';
          
          window.currentReportLang = res[`report_lang_${p.id}`] || 'English (US)';
          if (window.langDisplay) window.langDisplay.textContent = window.currentReportLang;
          else {
              let displayEl = document.getElementById('reportLangDisplay');
              if (displayEl) displayEl.textContent = window.currentReportLang;
          }
          
          if (window.activeProjectLeads.length === 0) {
              businessesTableBody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#6b7280;">No leads saved yet. Run the Google Maps scraper!</td></tr>';
          } else {
              applyFiltersAndRender();
          }
      });
  };

  loadProjects();

  // ========== STANDALONE SEO AUDIT LOGIC ==========
  runAuditBtn.addEventListener('click', async () => {
      let targetPath = auditUrl.value.trim();
      if (!targetPath) return;
      if (!targetPath.startsWith('http')) targetPath = 'https://' + targetPath;

      auditResults.classList.remove('hidden');
      runAuditBtn.disabled = true;
      runAuditBtn.textContent = 'Auditing...';
      
      auditScoreTag.className = 'tag tag-green';
      auditScoreTag.textContent = 'Scanning...';
      auditContacts.textContent = 'Scanning emails/socials...';
      auditIssuesList.innerHTML = '<li style="color:#fbbf24;">Connecting to domain structure...</li>';
      
      let baseScore = 100;
      let issues = [];
      let emails = new Set();
      let socials = new Set();
      let whatsapp = new Set();
      
      const socialDomains = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'youtube.com', 'tiktok.com'];
      const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/gi;

      try {
          // Evaluate Base Domain Properties
          const response = await new Promise(resolve => {
              chrome.runtime.sendMessage({ action: 'fetchHTML', url: targetPath }, resolve);
          });
          
          if (!response || response.error || !response.html || response.html.length < 50) {
             baseScore -= 60;
             issues.push(`Critical Resolution Framework Error: Unable to fetch external HTML.`);
          } else {
             const html = response.html;
             const doc = new DOMParser().parseFromString(html, "text/html");

             // SEO Core Extraction
             if (!doc.querySelector('title') || doc.querySelector('title').innerText.trim() === '') {
                 baseScore -= 10;
                 issues.push("Missing or empty <title> index tag");
             }
             if (!doc.querySelector('meta[name="description"]')) {
                 baseScore -= 10;
                 issues.push('Missing <meta name="description"> architecture string');
             }
             if (!doc.querySelector('h1')) {
                 baseScore -= 10;
                 issues.push('Missing primary <h1> structural header');
             }

             const imgs = Array.from(doc.querySelectorAll('img'));
             const badImgs = imgs.filter(i => !i.hasAttribute('alt'));
             if (badImgs.length > 0) {
                 baseScore -= 5;
                 issues.push(`Missing 'alt' accessibility variables on ${badImgs.length} active images`);
             }

             // Data Extractor 
             let ematches = html.matchAll(emailRegex);
             for (const m of ematches) {
                 let e = m[1].toLowerCase();
                 if (!e.endsWith('.png') && !e.endsWith('.jpg') && !e.endsWith('.webp') && !e.includes('sentry') && !e.includes('example')) {
                     emails.add(e);
                 }
             }

             const links = Array.from(doc.querySelectorAll('a[href]'));
             for (const a of links) {
                 let h = a.getAttribute('href') || "";
                 h = h.trim();
                 if (!h) continue;
                 
                 if (h.toLowerCase().startsWith('mailto:')) {
                     let e = h.replace('mailto:', '').split('?')[0].toLowerCase().trim();
                     if (e && e.includes('@')) emails.add(e);
                 } else if (h.toLowerCase().startsWith('tel:')) {
                     whatsapp.add(h.replace('tel:', '').trim());
                 } else {
                     try {
                         let host = new URL(h, targetPath).hostname.toLowerCase();
                         if (socialDomains.some(d => host.includes(d))) socials.add(host.replace('www.', ''));
                         else if (host.includes('wa.me') || host.includes('api.whatsapp.com')) whatsapp.add(host);
                     } catch(e) {}
                 }
             }

             if (socials.size === 0) {
                 baseScore -= 15;
                 issues.push("Zero digital social footprint (No recognizable social references)");
             }

             // Dedicated ping evaluation for generic automated traffic
             let rUrl = new URL('/robots.txt', targetPath).href;
             let rRes = await new Promise(res => chrome.runtime.sendMessage({ action: 'fetchHTML', url: rUrl }, res));
             if (!rRes || rRes.error || rRes.html.trim().toLowerCase().startsWith('<!doctype') || rRes.html.includes('<html')) {
                 baseScore -= 10;
                 issues.push("Missing robots.txt standard configuration payload");
             }

             let sUrl = new URL('/sitemap.xml', targetPath).href;
             let sRes = await new Promise(res => chrome.runtime.sendMessage({ action: 'fetchHTML', url: sUrl }, res));
             if (!sRes || sRes.error || !sRes.html.includes('<urlset') && !sRes.html.includes('<sitemapindex')) {
                 baseScore -= 10;
                 issues.push("Missing distinct sitemap.xml architecture map");
             }
          }
          
      } catch(e) {
          baseScore -= 50;
          issues.push("Fatal engine failure: " + e.message);
      }

      // Compile Output Display
      if (baseScore < 0) baseScore = 0;
      
      auditScoreTag.textContent = `${baseScore} / 100`;
      if (baseScore < 50) auditScoreTag.className = 'tag tag-red';
      else if (baseScore < 75) auditScoreTag.className = 'tag tag-yellow';
      else auditScoreTag.className = 'tag tag-green';

      auditIssuesList.innerHTML = '';
      if (issues.length === 0) {
          auditIssuesList.innerHTML = '<li style="color: #34d399;">Perfect Audit! Lead hits total standard SEO parameters.</li>';
      } else {
          issues.forEach(iss => {
             let li = document.createElement('li');
             li.textContent = iss;
             auditIssuesList.appendChild(li);
          });
      }

      auditContacts.innerHTML = '';
      let cx = [...emails, ...socials, ...whatsapp];
      if (cx.length === 0) auditContacts.textContent = 'None identified.';
      else {
          cx.forEach(c => {
             let d = document.createElement('div');
             d.style.marginBottom = '2px';
             d.textContent = c;
             auditContacts.appendChild(d);
          });
      }

      runAuditBtn.disabled = false;
      runAuditBtn.textContent = 'Audit Site';
  });

  generateBtn.addEventListener('click', async () => {
    const businessName = businessNameInput.value.trim();
    const industry = industryInput.value.trim();
    const issues = issuesInput.value.trim();

    if (!businessName || !industry || !issues) {
      errorBox.textContent = 'Please fill out all AI Generation fields.';
      errorBox.classList.remove('hidden');
      return;
    }

    errorBox.classList.add('hidden');
    resultsContainer.classList.add('hidden');
    loadingIndicator.classList.remove('hidden');
    generateBtn.disabled = true;
    
    pitchResults.textContent = 'Loading...';
    reportResults.textContent = 'Loading...';

    const pitchPrompt = `Create 3 pitch messages for a business named "${businessName}" in the "${industry}" industry. They are dealing with these issues: ${issues}.
The 3 messages should be:
1. Formal
2. Friendly
3. Aggressive sales

For each message, you MUST:
- Mention the business name
- Mention their issues
- Include a call to action.

Format the output clearly with headers for each message type.`;

    const reportPrompt = `Create a short audit summary and improvement suggestions for a business named "${businessName}" in the "${industry}" industry. They are dealing with these issues: ${issues}.
Format the output as a concise report.`;

    try {
      resultsContainer.classList.remove('hidden');

      const sendMessagePromise = (msg) => {
        return new Promise((resolve) => {
          chrome.runtime.sendMessage(msg, (response) => resolve(response));
        });
      };

      loadingIndicator.textContent = 'Generating Pitch Messages...';
      const pitchRes = await sendMessagePromise({ action: 'generateAI', prompt: pitchPrompt });
      if (chrome.runtime.lastError) throw new Error(chrome.runtime.lastError.message);
      if (pitchRes && pitchRes.error) throw new Error(pitchRes.error);
      pitchResults.textContent = pitchRes.data.response || pitchRes.data;

      loadingIndicator.textContent = 'Generating Report Summary...';
      const reportRes = await sendMessagePromise({ action: 'generateAI', prompt: reportPrompt });
      if (chrome.runtime.lastError) throw new Error(chrome.runtime.lastError.message);
      if (reportRes && reportRes.error) throw new Error(reportRes.error);
      reportResults.textContent = reportRes.data.response || reportRes.data;

    } catch (err) {
      errorBox.textContent = `Operation failed:\n${err.message}`;
      errorBox.classList.remove('hidden');
    } finally {
      loadingIndicator.classList.add('hidden');
      generateBtn.disabled = false;
      loadingIndicator.textContent = 'Generating content...';
    }
  });

  // ========== PROJECT ROW RENDERING ==========
  const renderLeadRow = (b, isNewScrape) => {
        const tr = document.createElement('tr');
        
        const nameTd = document.createElement('td');
        nameTd.textContent = b.name || 'Unknown';
        
        const ratingTd = document.createElement('td');
        let rVal = parseFloat(b.rating);
        ratingTd.textContent = b.rating || '-';
        if (rVal < 4.0 && rVal > 0) {
            ratingTd.style.color = '#ff9800'; 
            ratingTd.style.fontWeight = 'bold';
        }
        
        const reviewsTd = document.createElement('td');
        let revStr = String(b.reviews || '');
        let revVal = 0;
        if (revStr.toLowerCase().includes('k')) revVal = parseFloat(revStr.replace(/k/i,'')) * 1000;
        else revVal = parseInt(revStr.replace(/[^\d]/g, ''), 10);
        
        reviewsTd.textContent = b.reviews ? `${b.reviews} rev` : '-';
        if ((revVal < 50 && revVal > 0) || b.reviews === '-' || b.reviews === '0') {
            reviewsTd.style.color = '#ff9800';
            reviewsTd.style.fontWeight = 'bold';
        }
        
        const websiteTd = document.createElement('td');
        if (b.website && b.website.startsWith('http')) {
          const a = document.createElement('a');
          a.href = b.website;
          a.target = '_blank';
          try {
             let url = new URL(b.website);
             a.textContent = url.hostname.replace('www.', '');
          } catch(e) {
             a.textContent = 'Link';
          }
          websiteTd.appendChild(a);
        } else {
          websiteTd.textContent = '❌ No Website';
          websiteTd.style.color = '#ff6b6b';
          websiteTd.style.fontWeight = 'bold';
        }
        
        const emailsTd = document.createElement('td');
        const socialsTd = document.createElement('td');
        const whatsappTd = document.createElement('td');
        const auditTd = document.createElement('td');
        
        const maxPages = parseInt(maxCrawlPagesInput.value) || 0;

        if (isNewScrape) {
            auditTd.innerHTML = '<div style="display:flex; align-items:center; gap:6px;"><span style="color:#64748b; font-size: 0.85em;">Queued...</span></div>';
            emailsTd.innerHTML = '<span style="color:#64748b; font-size: 0.85em;">Queued...</span>';
            
            let retryCb = () => {
                auditTd.innerHTML = '<span style="color:#60a5fa; font-size: 0.85em;">Retrying queued...</span>';
                emailsTd.innerHTML = '<span style="color:#60a5fa; font-size: 0.85em;">Queued...</span>';
            };
            
            let taskFn = async () => {
                auditTd.innerHTML = '<div style="display:flex; align-items:center; gap:6px;"><span style="display:inline-block; width:12px; height:12px; border:2px solid rgba(255,255,255,0.1); border-top-color:#3b82f6; border-radius:50%; animation:spinner 1s linear infinite;"></span><span style="color:#64748b; font-size: 0.85em;">Auditing...</span></div>';
                
                b.auditPromise = runLeadAudit(b, auditTd).then(issues => {
                    b.auditScoreHTML = auditTd.innerHTML;
                    b.auditIssues = issues.length > 0 ? issues.join(', ') : 'No specific SEO issues found, needs general performance optimization';
                    syncLeadToStorage(b);
                    return b.auditIssues;
                });

                if (b.website && b.website.startsWith('http') && maxPages > 0) {
                    await crawlWebsite(b, maxPages, emailsTd, socialsTd, whatsappTd);
                } else {
                    emailsTd.textContent = '-'; socialsTd.textContent = '-'; whatsappTd.textContent = '-';
                    b.emailsHTML = '-'; b.socialsHTML = '-'; b.whatsappHTML = '-';
                    syncLeadToStorage(b);
                }
                
                await b.auditPromise;
            };
            
            window.leadQueue.enqueue(taskFn, b.name || "Unknown", retryCb);

        } else {
            auditTd.innerHTML = b.auditScoreHTML || '<span style="color:#64748b; font-size: 0.85em;">Auditing pending...</span>';
            emailsTd.innerHTML = b.emailsHTML || '-';
            socialsTd.innerHTML = b.socialsHTML || '-';
            whatsappTd.innerHTML = b.whatsappHTML || '-';
            
            if (b.auditIssues) b.auditPromise = Promise.resolve(b.auditIssues);
            else b.auditPromise = Promise.resolve('No data');
        }

        const aiTd = document.createElement('td');
        const aiBtn = document.createElement('button');
        aiBtn.textContent = 'Run / Retry AI';
        aiBtn.style.padding = '6px';
        aiBtn.style.fontSize = '0.75rem';
        aiBtn.style.backgroundColor = '#8b5cf6';
        aiBtn.style.minWidth = '75px';
        
        const reportBtn = document.createElement('button');
        reportBtn.textContent = 'Report';
        reportBtn.style.padding = '6px';
        reportBtn.style.fontSize = '0.75rem';
        reportBtn.style.backgroundColor = '#10b981';
        reportBtn.style.minWidth = '75px';
        reportBtn.style.marginTop = '4px';
        
        aiTd.appendChild(aiBtn);
        aiTd.appendChild(reportBtn);

        const expandedTr = document.createElement('tr');
        expandedTr.className = 'hidden';
        const expandedTd = document.createElement('td');
        expandedTd.colSpan = 9;
        expandedTd.style.backgroundColor = '#111827';
        expandedTd.style.boxShadow = 'inset 0px 4px 6px -2px rgba(0, 0, 0, 0.4)';
        expandedTd.style.padding = '0';
        expandedTr.appendChild(expandedTd);

        reportBtn.addEventListener('click', async () => {
             const overlay = document.getElementById('reportOverlay');
             const page = document.getElementById('reportPage');
             
             let aiKey = "ai_" + currentProjectId + "_" + b.name;
             let cached = await new Promise(res => chrome.storage.local.get([aiKey], res));
             
             let aiData = cached[aiKey] ? "AI Analysis Completed (See Extension)" : "No AI Analysis run yet. Run 'AI Tools' to enrich this report.";
             let compData = "Run 'AI Tools' to unlock Competitor Benchmarking insights.";
             
             let pTextFormatted = "No AI messages generated yet. Run 'AI Tools' to enrich this report.";
             
             if (cached[aiKey]) {
                 let tempDiv = document.createElement('div');
                 tempDiv.innerHTML = cached[aiKey];
                 
                 let pitchDiv = tempDiv.querySelector('#aiPitchText');
                 let reportDiv = tempDiv.querySelector('#aiReportText');
                 let compDiv = tempDiv.querySelector('#aiCompText');
                 
                 if (pitchDiv || reportDiv || compDiv) {
                     pTextFormatted = pitchDiv ? pitchDiv.innerText : '';
                     let rText = reportDiv ? reportDiv.innerText : '';
                     aiData = rText.trim();
                     compData = compDiv ? compDiv.innerText : '';
                 } else {
                     let rawText = tempDiv.innerText || aiData;
                     aiData = rawText.trim();
                     compData = "";
                 }
             }
             
             let allLeads = await new Promise(res => chrome.storage.local.get([`project_leads_${currentProjectId}`], r => res(r[`project_leads_${currentProjectId}`] || [])));
             let competitors = allLeads.filter(l => l.name !== b.name).sort((x, y) => ((y.reviews||0)*(y.rating||0)) - ((x.reviews||0)*(x.rating||0))).slice(0, 3);
                 
             let compHtmlGrid = `
                <div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.02); overflow: hidden; margin-bottom: 16px;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 14px; text-align: left;">
                        <thead style="background: rgba(126, 47, 242, 0.05); color: #7e2ff2; border-bottom: 2px solid #e2e8f0;">
                            <tr><th style="padding: 12px 16px;">Competitor</th><th style="padding: 12px 16px;">Rating</th><th style="padding: 12px 16px;">Reviews</th></tr>
                        </thead>
                        <tbody>
                            ${competitors.map((c, i) => `<tr style="border-bottom: 1px solid #f1f5f9; background: ${i % 2 === 0 ? 'white' : '#f8fafc'}; color: #475569;"><td style="padding: 12px 16px; font-weight: 500; color: #1e293b;">${c.name}</td><td style="padding: 12px 16px;">${c.rating}</td><td style="padding: 12px 16px;">${c.reviews}</td></tr>`).join('')}
                        </tbody>
                    </table>
                </div>
             `;
             
             if(competitors.length === 0) compHtmlGrid = `<div style="padding: 16px; color: #64748b;">Not enough local businesses scanned to form ranking.</div>`;
             
             let pageBreakHTML = '<div class="html2pdf__page-break" style="break-before: page; page-break-before: always; clear: both; display: block; width: 100%; height: 1px;"></div>';
             let corixHeaderHTML = pageBreakHTML + '<h2 style="color: #7e2ff2; margin-top: 30px; margin-bottom: 20px; font-size: 22px; font-weight: 600; font-family: Inter, Helvetica, Arial, sans-serif;">$1</h2>';
             
             aiData = aiData.replace(/##\s+(.*)/g, corixHeaderHTML);
             aiData = aiData.replace(pageBreakHTML, ''); // First section doesn't need double page break
             
             compData = compData.replace(/##\s+(Competitor Snapshot)/gi, corixHeaderHTML);
             compData = compData.replace(/##\s+(.*)/g, corixHeaderHTML);
             
             let cardRegex = /\[CARD\]\s*\*\*(.*?)\*\*\s*:\s*(.*)/g;
             let cardHTML = `<div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; margin-bottom: 16px; box-shadow: 0 2px 4px rgba(0,0,0,0.02);">
                                <div style="font-weight: 600; font-size: 16px; color: #1e293b; margin-bottom: 8px;">$1</div>
                                <div style="font-size: 14px; color: #475569; line-height: 1.5;">$2</div>
                             </div>`;
                             
             aiData = aiData.replace(cardRegex, cardHTML);
             compData = compData.replace(cardRegex, cardHTML);
             pTextFormatted = pTextFormatted.replace(cardRegex, cardHTML);
             
             const wrapParagraphs = (str) => {
                 return str.split('\n').filter(l => l.trim().length > 0).map(line => {
                     let trimmed = line.trim();
                     if (trimmed.startsWith('<h2') || trimmed.startsWith('<div') || trimmed.startsWith('<!--')) return trimmed;
                     return `<p style="margin-bottom: 16px; font-size: 14px; color: #475569; line-height: 1.5;">${trimmed}</p>`;
                 }).join('');
             };
             
             aiData = wrapParagraphs(aiData).replace(/\*\*(.*?)\*\*/g, '<strong style="color: #1e293b;">$1</strong>');
             compData = wrapParagraphs(compData).replace(/\*\*(.*?)\*\*/g, '<strong style="color: #1e293b;">$1</strong>');
             pTextFormatted = wrapParagraphs(pTextFormatted).replace(/\*\*(.*?)\*\*/g, '<strong style="color: #1e293b;">$1</strong>');
             
             // Inject Competitor Array below the Competitor header
             compData = compData.replace(corixHeaderHTML.replace('$1', 'Competitor Snapshot'), corixHeaderHTML.replace('$1', 'Competitor Snapshot') + compHtmlGrid);

             let sScore = parseInt((b.auditScoreHTML ? (b.auditScoreHTML.match(/[\d]+/) || ['0'])[0] : '0'));
             let riskLabel = sScore < 50 ? 'High Risk' : sScore < 80 ? 'Moderate' : 'Healthy';
             let riskColor = sScore < 50 ? '#ef4444' : sScore < 80 ? '#fbbf24' : '#10b981';
             
             let agencyConfig = await new Promise(res => chrome.storage.local.get(['scrapper_agency_config'], r => res(r.scrapper_agency_config || {name:'', logo:''})));
             let agencyName = agencyConfig.name || 'CorixTech';
             let logoPath = agencyConfig.logo || '';
             
             
             page.innerHTML = `
                 <!-- PAGE 1: COVER PAGE -->
                 <div style="padding: 40px; height: 1056px; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; background: white; font-family: Inter, Helvetica, Arial, sans-serif;">
                    ${logoPath ? `<img src="${logoPath}" alt="${agencyName} Logo" style="max-height: 100px; max-width: 300px; margin-bottom: 40px;">` : `<h1 style="color: #7e2ff2; font-size: 36px; margin-bottom: 40px; font-weight: bold;">${agencyName}</h1>`}
                    <h1 style="color: #1e293b; font-size: 32px; font-weight: bold; margin: 0 0 10px 0;">Digital Growth Audit</h1>
                    <h2 style="color: #64748b; font-size: 22px; font-weight: normal; margin: 0 0 40px 0;">Prepared for ${b.name}</h2>
                    <p style="color: #94a3b8; font-size: 14px;">${new Date().toLocaleDateString()}</p>
                 </div>
                 
                 <div class="html2pdf__page-break" style="break-before: page; page-break-before: always; clear: both; display: block; width: 100%; height: 1px;"></div>
                 
                 <!-- ABOVE THE FOLD IMPACT (STATIC CONVERSION ANCHOR) -->
                 <div style="font-family: Inter, Helvetica, Arial, sans-serif;">
                     <div style="background: rgba(126, 47, 242, 0.05); border-left: 4px solid #7e2ff2; padding: 24px; margin-bottom: 30px; border-radius: 0 8px 8px 0;">
                        <h2 style="color: #1e293b; font-size: 20px; font-weight: 600; margin-top: 0; margin-bottom: 12px;">Your business is currently missing potential customers online</h2>
                        <p style="color: #475569; font-size: 14px; margin-bottom: 16px;">Based on actual audit findings of <strong>${b.name}</strong>, we've identified critical vulnerabilities:</p>
                        <ul style="color: #475569; font-size: 14px; margin: 0; padding-left: 20px; line-height: 1.6;">
                            <li style="margin-bottom: 8px;"><b>Low visibility</b> compared to established local competitors.</li>
                            <li style="margin-bottom: 8px;"><b>Weak trust signals</b> directly impacting conversion rates.</li>
                            <li><b>Missed opportunities</b> leaving revenue on the table for others to claim.</li>
                        </ul>
                     </div>
                 
                 <!-- CORE REPORT PAGES (Separated dynamically by AI ## Headers) -->
                     ${aiData}
                     
                     <div class="html2pdf__page-break" style="break-before: page; page-break-before: always; clear: both; display: block; width: 100%; height: 1px;"></div>
                     
                     <h2 style="color: #7e2ff2; margin-top: 30px; margin-bottom: 20px; font-size: 22px; font-weight: 600;">Performance Score</h2>
                     <div style="background: white; border: 1px solid #e2e8f0; border-radius: 8px; padding: 20px; box-shadow: 0 2px 4px rgba(0,0,0,0.02); display: flex; align-items: center; gap: 24px; margin-bottom: 30px;">
                        <div style="font-size: 48px; font-weight: bold; color: ${riskColor}; margin: 0;">${sScore}<span style="font-size:24px; color:#94a3b8;">/100</span></div>
                        <div>
                            <div style="font-weight: 600; font-size: 18px; color: #1e293b; margin-bottom: 4px;">Status: <span style="color: ${riskColor};">${riskLabel}</span></div>
                            <div style="font-size: 14px; color: #475569;">This score evaluates active technical issues, digital footprint depth, and local listing optimization markers.</div>
                        </div>
                     </div>
                     
                     ${compData}
                     
                     <!-- MID-REPORT CTA -->
                     <div style="margin-top: 30px; margin-bottom: 30px; background: white; border: 1px solid #e2e8f0; padding: 24px; text-align: center; border-radius: 8px; box-shadow: 0 4px 6px rgba(0,0,0,0.05);">
                        <h3 style="color: #1e293b; font-size: 18px; font-weight: 600; margin: 0 0 12px 0;">Want help fixing this quickly?</h3>
                        <p style="color: #475569; font-size: 14px; margin: 0 0 20px 0;">Based on our analysis, the potential is huge. Let's discuss exactly how to implement these fixes.</p>
                        <div style="display: flex; gap: 12px; justify-content: center;">
                            <a href="https://corixtech.com/contact/" style="background: #ffffff; color: #7e2ff2; border: 1px solid #7e2ff2; padding: 12px 24px; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px;">Message on WhatsApp</a>
                            <a href="https://corixtech.com/contact/" style="background: #7e2ff2; color: #ffffff; padding: 12px 24px; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px;">Book a Call</a>
                        </div>
                     </div>
                     
                     <!-- FINAL CALL TO ACTION BOX -->
                     <div class="html2pdf__page-break" style="break-before: page; page-break-before: always; clear: both; display: block; width: 100%; height: 1px;"></div>
                     <div style="margin-top: 40px; background-color: rgba(126, 47, 242, 0.05); border: 1px solid rgba(126, 47, 242, 0.2); padding: 50px 40px; text-align: center; border-radius: 8px;">
                        <h3 style="color: #1e293b; font-size: 24px; font-weight: 600; margin: 0 0 16px 0;">Ready to accelerate your growth?</h3>
                        <p style="color: #475569; font-size: 14px; margin: 0 0 24px 0; line-height: 1.6;">Our team specializes in resolving exactly these vulnerabilities for businesses like ${b.name}.</p>
                        <div style="display: flex; gap: 16px; justify-content: center; margin-bottom: 24px;">
                            <a href="https://corixtech.com/contact/" style="background: white; color: #7e2ff2; border: 1px solid #7e2ff2; padding: 14px 28px; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px;">Message on WhatsApp</a>
                            <a href="https://corixtech.com/contact/" style="background: #7e2ff2; color: #ffffff; padding: 14px 28px; text-decoration: none; font-weight: 600; font-size: 14px; border-radius: 6px;">Book a Call</a>
                        </div>
                        <p style="color: #94a3b8; font-size: 12px; margin: 0;">No obligation • Quick discussion • We'll walk you through everything</p>
                     </div>
                 </div>
                 
                 <div class="html2pdf__page-break" style="break-before: page; page-break-before: always; clear: both; display: block; width: 100%; height: 1px;"></div>
                 
                 <!-- PAGE 6: INTERNAL OUTREACH PLAYBOOK -->
                 <div style="font-family: Inter, Helvetica, Arial, sans-serif;">
                     <h2 style="color: #7e2ff2; margin-top: 30px; margin-bottom: 10px; font-size: 22px; font-weight: 600;">Outreach Sequences</h2>
                     <p style="color: #475569; font-size: 14px; margin-bottom: 30px; padding-bottom: 10px; border-bottom: 1px solid #f1f5f9;">Confidential Internal Resource - Tailored based on technical vulnerabilities of ${b.name}</p>
                     
                     ${pTextFormatted.replace(/(As an AI language model|Here are the|I am an AI)/gi, '').trim() || '<p>No AI messages generated yet. Run AI Tools.</p>'}
                     
                     <div style="margin-top: 60px; text-align: center; color: #cbd5e1; font-size: 12px; border-top: 1px solid #f1f5f9; padding-top: 20px;">
                        End of Playbook
                     </div>
                 </div>
             `;
             
             window.currentReportBusinessName = b.name;
             overlay.classList.remove('hidden');
        });

        aiBtn.addEventListener('click', async () => {
             if (!expandedTr.classList.contains('hidden') && expandedTd.dataset.loaded) {
                 expandedTr.classList.add('hidden');
                 aiBtn.textContent = 'AI Tools';
                 return;
             } else if (expandedTd.dataset.loaded) {
                 expandedTr.classList.remove('hidden');
                 aiBtn.textContent = 'Hide AI';
                 return;
             }
             
             expandedTr.classList.remove('hidden');
             aiBtn.disabled = true;
             aiBtn.textContent = 'AI...';
             
             let aiKey = "ai_" + currentProjectId + "_" + b.name;
             try {
                 let cached = await new Promise(res => chrome.storage.local.get([aiKey], res));
                 if (cached[aiKey]) {
                     expandedTd.innerHTML = cached[aiKey];
                     expandedTd.dataset.loaded = 'true';
                     aiBtn.disabled = false;
                     aiBtn.textContent = 'Hide AI';
                     return;
                 }
                 
                 expandedTd.innerHTML = '<div style="padding: 16px; font-size: 0.85rem; color: #fbbf24; text-align:center;">Analyzing lead data & generating AI Pitch, Report & Competitor Analysis... <span class="spinner"></span></div>';
                 let issuesText = await b.auditPromise;
                 let allLeads = await new Promise(res => chrome.storage.local.get([`project_leads_${currentProjectId}`], r => res(r[`project_leads_${currentProjectId}`] || [])));
                 let competitors = allLeads.filter(l => l.name !== b.name)
                     .sort((x, y) => ((y.reviews||0)*(y.rating||0)) - ((x.reviews||0)*(x.rating||0)))
                     .slice(0, 3);
                     
                 let compContext = competitors.map((c, i) => `${i+1}. ${c.name} (Rating: ${c.rating}, Reviews: ${c.reviews})`).join('\n');
                 let transInst = `\n\nIMPORTANT INSTRUCTION: Translate and write ALL output content explicitly into: ${window.currentReportLang || 'English (US)'}. Maintain the exact markdown structures and tags requested.`;
                 
                 const pitchPrompt = `You are a professional outreach strategist for CorixTech. Write 3 outreach messages (1. Formal, 2. Friendly, 3. Direct) for "${b.name}". They have these technical issues: ${issuesText}. Mention exactly 1 issue. Weave in soft scarcity (e.g. "We are currently reviewing a few businesses in your area... Spots are limited"). Push to a call. Link: https://corixtech.com/contact/
Write these EXACT sections using Markdown format (## Header):
## Outreach Sequences
For each message, start the line exactly with "[CARD] **[Type]**:" (e.g. "[CARD] **Formal**: Hello..."). Personalize it. Add light curiosity. No spam logic. DO NOT include AI disclaimers.` + transInst;
                 
                 const reportPrompt = `You are an expert digital growth auditor at CorixTech. Write a detailed digital presence audit for "${b.name}" based on these issues: ${issuesText}. Frame every issue as a massive problem causing lost customers.
Use exactly these Markdown Headers (## Header):
## Executive Summary
3 short paragraphs: 1. Current state. 2. Real consequence (lost revenue). 3. Micro-agreement: "Customers often check reviews before calling, meaning poor visibility equals missed sales. Here's how this can be improved."
## Top Priority Issues
Start each issue on a new line exactly with "[CARD] **[Issue Title]**:" followed by what is happening and the brutal real-world impact.
## Detailed Audit
Start each section (Website, SEO, Reviews, Social) on a new line exactly with "[CARD] **[Category]**:" followed by short status and exactly why it hurts their trust. Follow with "Fixing this instantly improves your call rate."

DO NOT output filler. Bold key phrases. Tone is calm expert.` + transInst;

                 let compPrompt = `You are an expert digital growth auditor at CorixTech. Target business: "${b.name}" against top competitors:\n${compContext}
Use exactly these Markdown Headers (## Header):
## Revenue Opportunity
Start exactly with "[CARD] **Opportunity**:" explaining missed potential via calls/trust compared to competition.
## Quick Wins
Start each win on a new line exactly with "[CARD] **[Action]**:" listing exactly the Action and the Result (e.g. "Add 10 real reviews -> Improves trust and increases call rate").
## Before vs After
Start exactly with "[CARD] **State Shift**:" simple comparison. Current: Low visibility. After: Dominant presence.
## Final Message
A short human closing message. "This audit was prepared by CorixTech after reviewing your current online presence. Based on our analysis, the potential is huge."

DO NOT output filler. Bold key phrases. Keep lines short, simple, scannable.` + transInst;
                 
                 const sendMessagePromise = (msg) => {
                    return new Promise((resolve) => {
                      chrome.runtime.sendMessage(msg, (response) => resolve(response));
                    });
                 };
                 
                 let pitchRes = await sendMessagePromise({ action: 'generateAI', prompt: pitchPrompt });
                 let reportRes = await sendMessagePromise({ action: 'generateAI', prompt: reportPrompt });
                 let compRes = competitors.length > 0 ? await sendMessagePromise({ action: 'generateAI', prompt: compPrompt }) : { data: "Not enough competitors searched yet to form an analysis." };
                 
                 if (pitchRes.error || reportRes.error) throw new Error(pitchRes.error || reportRes.error);
                 
                 let html = `
                    <div style="padding: 16px; display: flex; gap: 16px; flex-wrap: wrap;">
                       <div style="flex: 1; min-width: 300px; background-color: #1f2937; border: 1px solid #374151; border-radius: 6px; padding: 12px;">
                          <h4 style="margin:0 0 10px 0; color: #60a5fa;">AI Pitches</h4>
                          <div id="aiPitchText" style="white-space: pre-wrap; color: #d1d5db; font-size: 0.85rem; max-height: 280px; overflow-y: auto; padding-right:8px;">${(pitchRes.data.response || pitchRes.data).trim()}</div>
                       </div>
                       <div style="flex: 1; min-width: 300px; background-color: #1f2937; border: 1px solid #374151; border-radius: 6px; padding: 12px;">
                          <h4 style="margin:0 0 10px 0; color: #10b981;">Audit Report</h4>
                          <div id="aiReportText" style="white-space: pre-wrap; color: #d1d5db; font-size: 0.85rem; max-height: 280px; overflow-y: auto; padding-right:8px;">${(reportRes.data.response || reportRes.data).trim()}</div>
                       </div>
                       <div style="flex: 1; min-width: 300px; background-color: #1f2937; border: 1px solid #374151; border-radius: 6px; padding: 12px;">
                          <h4 style="margin:0 0 10px 0; color: #f59e0b;">Competitor Analysis</h4>
                          <div id="aiCompText" style="white-space: pre-wrap; color: #d1d5db; font-size: 0.85rem; max-height: 280px; overflow-y: auto; padding-right:8px;">${(compRes.data.response || compRes.data).trim()}</div>
                       </div>
                    </div>
                 `;
                 
                 expandedTd.innerHTML = html;
                 expandedTd.dataset.loaded = 'true';
                 await new Promise(res => chrome.storage.local.set({[aiKey]: html}, res));
                 
             } catch(err) {
                 expandedTd.innerHTML = `<div style="padding: 16px; color: #ef4444; font-size: 0.85rem; text-align:center;">Generation Error: ${err.message}</div>`;
             } finally {
                 aiBtn.disabled = false;
                 if (expandedTd.dataset.loaded) aiBtn.textContent = 'Hide AI';
                 else aiBtn.textContent = 'Retry AI';
             }
        });

        tr.appendChild(nameTd);
        tr.appendChild(ratingTd);
        tr.appendChild(reviewsTd);
        tr.appendChild(websiteTd);
        tr.appendChild(auditTd);
        tr.appendChild(emailsTd);
        tr.appendChild(socialsTd);
        tr.appendChild(whatsappTd);
        tr.appendChild(aiTd);
        businessesTableBody.appendChild(tr);
        businessesTableBody.appendChild(expandedTr);
  };

  // ========== MAPS SCRAPER LOGIC ==========
  
  scrapeMapsBtn.addEventListener('click', async () => {
    if (!currentProjectId) {
         errorBox.textContent = 'Please open a project first to push leads into!';
         errorBox.classList.remove('hidden');
         return;
    }
    scrapeMapsBtn.disabled = true;
    scrapeMapsBtn.textContent = 'Scraping tab... (Please wait)';
    errorBox.classList.add('hidden');
    
    try {
      const allTabs = await chrome.tabs.query({});
      const mapTabs = allTabs.filter(t => t.url && t.url.includes('google.com/maps'));
      
      if (mapTabs.length === 0) {
        throw new Error('Google Maps tab not found. Please open Google Maps in another browser tab and search for businesses first.');
      }
      
      const tab = mapTabs[0];

      const injectionResults = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: scrapeGoogleMapsData,
      });

      const data = injectionResults[0]?.result;
      if (!data) throw new Error('No data received from tab script.');
      if (data.error) throw new Error(data.error);

      // Render appending to existing state
      const currentNoLeadsText = businessesTableBody.querySelector('td[colspan="9"]');
      if (currentNoLeadsText) businessesTableBody.innerHTML = '';
      
      chrome.storage.local.get([`project_leads_${currentProjectId}`], (res) => {
          let leads = res[`project_leads_${currentProjectId}`] || [];
          data.businesses.forEach(b => {
              leads.push(b);
              renderLeadRow(b, true);
          });
          chrome.storage.local.set({ [`project_leads_${currentProjectId}`]: leads });
      });

    } catch (err) {
      console.error(err);
      errorBox.textContent = `Scrape Error: ${err.message}`;
      errorBox.classList.remove('hidden');
    } finally {
      scrapeMapsBtn.disabled = false;
      scrapeMapsBtn.textContent = 'Scrape Google Maps';
    }
  });

  // --- REPORT EXPORT LOGIC ---
  const reportOverlay = document.getElementById('reportOverlay');
  
  // Agency Config persistence
  const agencyNameInput = document.getElementById('agencyNameInput');
  const agencyLogoInput = document.getElementById('agencyLogoInput');
  const agencyLogoBase64 = document.getElementById('agencyLogoBase64');
  const saveAgencyConfigBtn = document.getElementById('saveAgencyConfigBtn');
  
  chrome.storage.local.get(['scrapper_agency_config'], (res) => {
      let cfg = res.scrapper_agency_config || {name:'', logo:''};
      if(agencyNameInput) agencyNameInput.value = cfg.name;
      if(agencyLogoBase64) agencyLogoBase64.value = cfg.logo;
  });
  
  if (agencyLogoInput) {
      agencyLogoInput.addEventListener('change', (e) => {
          let file = e.target.files[0];
          if (!file) return;
          let reader = new FileReader();
          reader.onload = (event) => {
              if(agencyLogoBase64) agencyLogoBase64.value = event.target.result;
          };
          reader.readAsDataURL(file);
      });
  }
  
  if (saveAgencyConfigBtn) {
      saveAgencyConfigBtn.addEventListener('click', () => {
          let cfg = { 
              name: agencyNameInput ? agencyNameInput.value.trim() : '', 
              logo: agencyLogoBase64 ? agencyLogoBase64.value : '' 
          };
          chrome.storage.local.set({ scrapper_agency_config: cfg }, () => {
              saveAgencyConfigBtn.textContent = 'Saved!';
              setTimeout(() => saveAgencyConfigBtn.textContent = 'Save & Apply', 2000);
          });
      });
  }

  document.getElementById('closeReportBtn').addEventListener('click', () => {
      reportOverlay.classList.add('hidden');
  });

  document.getElementById('downloadPdfBtn').addEventListener('click', () => {
      const page = document.getElementById('reportPage');
      const opt = {
         margin:       0,
         filename:     `${(window.currentReportBusinessName || 'Lead').replace(/[^a-z0-9]/gi, '_').toLowerCase()}_report.pdf`,
         image:        { type: 'jpeg', quality: 0.98 },
         html2canvas:  { scale: 2 },
         jsPDF:        { unit: 'mm', format: 'letter', orientation: 'portrait' },
         pagebreak:    { mode: ['avoid-all', 'css', 'legacy'] }
      };
      
      let btn = document.getElementById('downloadPdfBtn');
      let ogText = btn.textContent;
      btn.textContent = 'Generating...';
      
      html2pdf().set(opt).from(page).save().then(() => {
          btn.textContent = ogText;
      });
  });
  
  document.getElementById('downloadWordBtn').addEventListener('click', () => {
      const page = document.getElementById('reportPage');
      let html = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
      <head><meta charset='utf-8'><title>Export HTML to Word Docs</title></head><body>`;
      html += page.innerHTML;
      html += `</body></html>`;
      
      let blob = new Blob(['\ufeff', html], { type: 'application/msword' });
      let url = URL.createObjectURL(blob);
      let link = document.createElement('a');
      link.href = url;
      link.download = `${(window.currentReportBusinessName || 'Lead').replace(/[^a-z0-9]/gi, '_').toLowerCase()}_report.doc`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
  });

  const getCleanText = (htmlStr) => {
      if(!htmlStr) return '';
      let tempParams = document.createElement('div');
      tempParams.innerHTML = htmlStr;
      return tempParams.textContent || tempParams.innerText || '';
  };

  document.getElementById('exportCsvBtn').addEventListener('click', () => {
      if (!currentProjectId) return;
      chrome.storage.local.get([`project_leads_${currentProjectId}`], (res) => {
          let leads = res[`project_leads_${currentProjectId}`] || [];
          if (leads.length === 0) return alert('No leads to export.');

          let csvContent = 'Name,Website,Rating,Reviews,Emails,Socials,WhatsApp,Audit Score,Audit Issues\\n';
          
          leads.forEach(b => {
              let row = [
                  b.name || '',
                  b.website || '',
                  b.rating || '0',
                  b.reviews || '0',
                  getCleanText(b.emailsHTML),
                  getCleanText(b.socialsHTML),
                  getCleanText(b.whatsappHTML),
                  getCleanText(b.auditScoreHTML),
                  b.auditIssues || ''
              ];
              
              let formattedRow = row.map(str => {
                  let v = String(str).replace(/"/g, '""');
                  return `"${v}"`;
              }).join(',');
              
              csvContent += formattedRow + '\\n';
          });
          
          let blob = new Blob(["\\ufeff", csvContent], { type: 'text/csv;charset=utf-8;' });
          let url = URL.createObjectURL(blob);
          let link = document.createElement("a");
          link.setAttribute("href", url);
          link.setAttribute("download", `project_${currentProjectId}_data.csv`);
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
      });
  });

  document.getElementById('exportExcelBtn').addEventListener('click', () => {
      if (!currentProjectId) return;
      chrome.storage.local.get([`project_leads_${currentProjectId}`], (res) => {
          let leads = res[`project_leads_${currentProjectId}`] || [];
          if (leads.length === 0) return alert('No leads to export.');

          let htmlTable = `
          <html xmlns:x="urn:schemas-microsoft-com:office:excel">
            <head>
              <meta charset="UTF-8">
              <!--[if gte mso 9]>
              <xml>
                  <x:ExcelWorkbook>
                      <x:ExcelWorksheets>
                          <x:ExcelWorksheet>
                              <x:Name>Leads Data</x:Name>
                              <x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>
                          </x:ExcelWorksheet>
                      </x:ExcelWorksheets>
                  </x:ExcelWorkbook>
              </xml>
              <![endif]-->
            </head>
            <body>
              <table border="1">
                <thead style="background-color: #7e2ff2; color: #ffffff; font-weight: bold;">
                  <tr>
                    <th>Name</th><th>Website</th><th>Rating</th><th>Reviews</th>
                    <th>Emails</th><th>Social Links</th><th>WhatsApp</th>
                    <th>Audit Score</th><th>Audit Issues</th>
                  </tr>
                </thead>
                <tbody>`;

          leads.forEach(b => {
              htmlTable += `
                <tr>
                  <td>${String(b.name || '').replace(/</g,'&lt;')}</td>
                  <td>${String(b.website || '').replace(/</g,'&lt;')}</td>
                  <td>${b.rating || '0'}</td>
                  <td>${b.reviews || '0'}</td>
                  <td>${getCleanText(b.emailsHTML).replace(/</g,'&lt;')}</td>
                  <td>${getCleanText(b.socialsHTML).replace(/</g,'&lt;')}</td>
                  <td>${getCleanText(b.whatsappHTML).replace(/</g,'&lt;')}</td>
                  <td>${getCleanText(b.auditScoreHTML).replace(/</g,'&lt;')}</td>
                  <td>${String(b.auditIssues || '').replace(/</g,'&lt;')}</td>
                </tr>`;
          });

          htmlTable += `</tbody></table></body></html>`;

          let blob = new Blob(["\\ufeff", htmlTable], { type: 'application/vnd.ms-excel' });
          let url = URL.createObjectURL(blob);
          let link = document.createElement("a");
          link.href = url;
          link.download = `project_${currentProjectId}_data.xls`;
          document.body.appendChild(link);
          link.click();
          document.body.removeChild(link);
          URL.revokeObjectURL(url);
      });
  });

});

// Detached asynchronous parallel worker to deeply extract site context without locking the Extension
async function crawlWebsite(b, maxPages, emailsTd, socialsTd, whatsappTd) {
  let startUrl = b.website;
  
  emailsTd.innerHTML = '<span style="color:#64748b;">Crawling... <span class="spinner"></span></span>';
  socialsTd.innerHTML = '<span style="color:#64748b;">Crawling...</span>';
  whatsappTd.innerHTML = '<span style="color:#64748b;">Crawling...</span>';
  
  let emails = new Set();
  let socials = new Set();
  let whatsapp = new Set();

  let visited = new Set();
  let queue = [startUrl];

  const socialDomains = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'youtube.com', 'tiktok.com'];
  const emailRegex = /([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)/gi;

  let baseHostname = '';
  try {
     baseHostname = new URL(startUrl).hostname.replace('www.', '');
  } catch(e) { return; }

  while(queue.length > 0 && visited.size < maxPages) {
      let currentUrl = queue.shift();
      
      // Clean query strings to prevent identical page reloading
      try { 
         let purl = new URL(currentUrl); 
         currentUrl = purl.origin + purl.pathname; 
      } catch(e) {}

      if (visited.has(currentUrl)) continue;
      visited.add(currentUrl);

      try {
          const response = await new Promise(resolve => {
              chrome.runtime.sendMessage({ action: 'fetchHTML', url: currentUrl }, resolve);
          });
          
          if (!response || response.error || !response.html) continue;
          
          const html = response.html;

          // Standard Regex capture on raw memory string (Fastest for bulk operations)
          let ematches = html.matchAll(emailRegex);
          for (const m of ematches) {
              let e = m[1].toLowerCase();
              if (!e.endsWith('.png') && !e.endsWith('.jpg') && !e.endsWith('.jpeg') && !e.endsWith('.webp') && !e.includes('sentry') && !e.includes('example')) {
                  emails.add(e);
              }
          }

          // Use DOMParser for hyper-accurate structural extraction of valid tags
          const doc = new DOMParser().parseFromString(html, "text/html");
          const links = Array.from(doc.querySelectorAll('a[href]'));

          for (const a of links) {
              let h = a.getAttribute('href') || "";
              h = h.trim();
              if (!h) continue;
              
              if (h.toLowerCase().startsWith('mailto:')) {
                  let e = h.replace('mailto:', '').split('?')[0].toLowerCase().trim();
                  if (e && e.includes('@')) emails.add(e);
              } else if (h.toLowerCase().startsWith('tel:')) {
                  whatsapp.add(h.replace('tel:', '').trim());
              } else {
                  try {
                      let full = new URL(h, currentUrl).href;
                      let host = new URL(full).hostname.toLowerCase();

                      if (socialDomains.some(d => host.includes(d))) {
                          // Exclude generic share intent links
                          if (!full.includes('intent/') && !full.includes('share?')) {
                             socials.add(full);
                          }
                      } else if (host.includes('wa.me') || host.includes('api.whatsapp.com')) {
                          whatsapp.add(full);
                      } else if (host === baseHostname || host.endsWith('.' + baseHostname)) {
                          let cleanUrl = full.split('#')[0];
                          if (!cleanUrl.includes('.pdf') && !cleanUrl.includes('.jpg') && !cleanUrl.includes('.png')) {
                              if (!visited.has(cleanUrl) && !queue.includes(cleanUrl)) {
                                  queue.push(cleanUrl);
                              }
                          }
                      }
                  } catch(e) {}
              }
          }
          
          emailsTd.innerHTML = `<span style="color:#64748b;">Crawling... (${visited.size}/${maxPages})</span>`;

      } catch(err) {
          console.error('Crawler err on ', currentUrl, err);
      }
  }

  // Once Exhausted, structurally build the final presentation DOM for this row
  const buildFinal = (td, set, isLink) => {
      td.innerHTML = '';
      if (set.size === 0) {
          td.textContent = '-';
      } else {
          set.forEach(val => {
             let d = document.createElement('div');
             d.style.marginBottom = '2px';
             
             if (isLink) {
                 let link = document.createElement('a');
                 try {
                     let url = new URL(val);
                     if (val.includes('wa.me')) link.href = val;
                     else if (val.startsWith('http')) link.href = val;
                     else link.href = 'https://' + val;
                     link.target = '_blank';
                     
                     let txt = url.hostname.replace('www.', '');
                     if (txt.includes('instagram')) txt = 'Instagram';
                     else if (txt.includes('facebook')) txt = 'Facebook';
                     else if (txt.includes('twitter') || txt.includes('x.com')) txt = 'X (Twitter)';
                     else if (txt.includes('linkedin')) txt = 'LinkedIn';
                     else if (txt.includes('youtube')) txt = 'YouTube';
                     else if (txt.includes('tiktok')) txt = 'TikTok';
                     else if (txt.includes('wa.me') || txt.includes('api.whatsapp')) {
                        txt = 'WhatsApp';
                        link.style.color = '#10b981';
                     }
                     
                     link.textContent = txt;
                     d.appendChild(link);
                 } catch(e) {
                     link.href = val;
                     link.textContent = 'Link';
                     d.appendChild(link);
                 }
             } else {
                 if (val.startsWith('http') || val.includes('wa.me')) {
                     let link = document.createElement('a');
                     link.href = val;
                     link.target = '_blank';
                     link.textContent = 'WhatsApp';
                     link.style.color = '#10b981';
                     d.appendChild(link);
                 } else {
                     d.textContent = val;
                 }
             }
             td.appendChild(d);
          });
      }
  };

  buildFinal(emailsTd, emails, false);
  buildFinal(socialsTd, socials, true);
  buildFinal(whatsappTd, whatsapp, false); // Numbers rendered as text, 'wa.me' parsed appropriately above

  b.emailsHTML = emailsTd.innerHTML;
  b.socialsHTML = socialsTd.innerHTML;
  b.whatsappHTML = whatsappTd.innerHTML;
  syncLeadToStorage(b);
}

// The injected function running securely inside the active maps tab DOM
async function scrapeGoogleMapsData() {
  return new Promise(async (resolve) => {
    try {
      const maxResults = 50;
      const uniqueBusinesses = new Map();
      const delay = (ms) => new Promise(res => setTimeout(res, ms));

      const isQualifiedLead = (ratingText, reviewText, hasWebsite, hasSocial) => {
         let r = parseFloat(ratingText);
         let cAttr = String(reviewText).toLowerCase();
         let c = 0;
         
         if (cAttr.includes('k')) {
             c = parseFloat(cAttr.replace('k','')) * 1000;
         } else {
             c = parseInt(cAttr.replace(/[^\d]/g, ''), 10);
         }
         
         if (isNaN(c)) c = 0;
         if (isNaN(r)) r = 0;
         
         // Qualifiers: Broad search. If ANY condition is met, consider it a prospect.
         if (!hasWebsite || c < 50 || (r > 0 && r < 4.0)) return true;
         
         return false;
      };

      let processedNodes = new Set();
      let scrollAttempts = 0;

      let feedContainer = document.querySelector('[role="feed"]');
      if (!feedContainer) {
          let mains = document.querySelectorAll('[role="main"]');
          for (let m of mains) {
             if (m.querySelector('a[href*="/maps/place/"]')) {
                feedContainer = m;
                break;
             }
          }
      }

      let expansionAttempts = 0;
      let globalSearchExhausted = false;

      // Expansion Macro Loop: Allows 3 full map zoom-outs if list is depleted
      while (uniqueBusinesses.size < maxResults && expansionAttempts < 4 && !globalSearchExhausted) {
          
          let consecutiveEmptyScrolls = 0;
          let scrollAttempts = 0;

          // Exhaustive local feed loop (can scroll over 120 times if list is massive)
          while (uniqueBusinesses.size < maxResults && scrollAttempts < 150) {
             let activeLinks = Array.from(document.querySelectorAll('a[href*="/maps/place/"]'));
             
             let newlyProcessed = 0;

             activeLinks = activeLinks.filter(el => {
                 if (processedNodes.has(el)) return false;
                 
                 let name = el.getAttribute('aria-label');
                 if (!name || name.trim().length <= 2) return false;
                 
                 const lowerName = name.toLowerCase();
                 if (['directions', 'share', 'save', 'website', 'call', 'menu', 'book', 'reserve', 'order', 'send', 'about', 'clear', 'search', 'flights'].some(k => lowerName === k)) return false;
                 if (lowerName.includes('photo') || lowerName.includes('zoom') || lowerName.includes('reviews')) return false;

                 // Ensure element is actually nested in a structural view to prevent clicking header buttons
                 let parent = el.parentElement;
                 for(let i=0; i<8; i++) {
                     if(parent && parent.getAttribute && (parent.getAttribute('role') === 'feed' || parent.getAttribute('role') === 'main')) return true;
                     if(parent) parent = parent.parentElement;
                 }
                 return false;
             });

             for (let link of activeLinks) {
                 if (uniqueBusinesses.size >= maxResults) break;
                 
                 processedNodes.add(link);
                 newlyProcessed++;
                 
                 let name = link.getAttribute('aria-label');
                 if (uniqueBusinesses.has(name)) continue;

                 // Navigate into view
                 link.scrollIntoView({ behavior: 'instant', block: 'center' });
                 await delay(250); 
                 
                 // Fallback dual-trigger to combat SPA navigation evasion
                 try {
                     // Try preventing hard navigations during the tick
                     let oldHref = link.getAttribute('href');
                     if(oldHref && oldHref.includes('/aclk')) {
                         continue; // AD redirect link, skip to prevent frame crash
                     }
                     link.click();
                 } catch(e) {
                     link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
                 }
                 
                 // Await hydration
                 await delay(1800);
                 
                 // Isolate the right pane Context
                 let rightPane = null;
                 let roleMains = Array.from(document.querySelectorAll('[role="main"]'));
                 for (let m of roleMains) {
                     if (m.getAttribute('aria-label') === name) rightPane = m;
                 }
                 if (!rightPane) rightPane = document.body; // absolute fallback

                 let text = rightPane.innerText || "";

                 let ratingMatch = text.match(/([\d]+[\.,][\d]+)\s*(?:\n|\s)*(?:stars?|rating|.*?out of 5)?\s*(?:\n|\s)*\(([\d,kK\+]+)\)/i) || text.match(/([\d]+[\.,][\d]+)\s*(?:\n|\s)*([\d,kK\+]+)\s*reviews/i);
                 
                 let rating = null;
                 let reviews = null;
                 if (ratingMatch) {
                     rating = ratingMatch[1];
                     reviews = ratingMatch[2] || ratingMatch[3];
                 }

                 let hasWebsite = false;
                 let websiteEl = rightPane.querySelector('a[data-value="Website"], a[href*="google.com/url?q="]');
                 if (websiteEl) hasWebsite = true;

                 let allPaneLinks = Array.from(rightPane.querySelectorAll('a[href]'));
                 for (let a of allPaneLinks) {
                     let h = (a.href || "").toLowerCase();
                     if (h.includes('website') || (h.includes('.com') && !h.includes('google.com'))) hasWebsite = true;
                 }

                 let hasSocial = false;
                 const socialDomains = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'tiktok.com'];
                 for (let a of allPaneLinks) {
                     if (socialDomains.some(d => (a.href || "").toLowerCase().includes(d))) hasSocial = true;
                 }

                 if (isQualifiedLead(rating, reviews, hasWebsite, hasSocial)) {
                     uniqueBusinesses.set(name, {
                         name,
                         rating: rating || '-',
                         reviews: reviews || '-',
                         website: 'None'
                     });
                     try {
                         chrome.runtime.sendMessage({ 
                            action: 'scrapeProgress', 
                            name: name,
                            count: uniqueBusinesses.size, 
                            max: maxResults 
                         });
                     } catch(e) {}
                 }
             }

             if (uniqueBusinesses.size >= maxResults) break;

             if (newlyProcessed === 0) {
                 consecutiveEmptyScrolls++;
             } else {
                 consecutiveEmptyScrolls = 0;
             }

             // Google Maps definitively ends rendering when no new chunks load over consecutive visual scroll thresholds
             if (consecutiveEmptyScrolls >= 3) {
                 break; 
             }

             // Propel the main feed downward
             if (feedContainer) {
                feedContainer.scrollBy({ top: 1800, behavior: 'instant' });
             } else {
                let genericMains = document.querySelectorAll('[role="main"]');
                for (let m of genericMains) m.scrollBy(0, 1800);
             }

             await delay(1200);
             scrollAttempts++;
          }
          
          if (uniqueBusinesses.size >= maxResults) break;
          
          // Physical Map Environment Expansion protocol
          expansionAttempts++;
          
          let zoomOutBtn = document.querySelector('button[aria-label="Zoom out"], button#widget-zoom-out');
          if (zoomOutBtn) {
              zoomOutBtn.click();
              await delay(800);
              zoomOutBtn.click(); // Double zoom to meaningfully encompass neighboring towns
              await delay(2000);
          }
          
          let mapButtons = Array.from(document.querySelectorAll('button, span'));
          let searchBtn = mapButtons.find(b => (b.innerText || '').toLowerCase() === 'search this area');
          
          if (searchBtn) {
              searchBtn.click();
              await delay(3500); // Massive delay to await Google fetching entirely new map bounding box results
              
              // Recalibrate DOM feed references 
              feedContainer = document.querySelector('[role="feed"]');
          } else {
              // If we zoomed out but no "Search Area" prompted, Google either auto-searched via 'update context map' checkbox, OR we broke limits
              await delay(3000); 
              
              // Verify if new content explicitly arrived
              let testLinks = Array.from(document.querySelectorAll('a[href*="/maps/place/"]'));
              if (testLinks.filter(el => !processedNodes.has(el)).length === 0) {
                  globalSearchExhausted = true; // Hard exit flag, no further bounds available
              }
          }
      }

      if (uniqueBusinesses.size === 0) {
          return resolve({ error: "Extracted 0 qualified leads. All scanned businesses matching your keyword had existing websites/socials and strong reviews. Try searching a broader area or a different keyword." });
      }

      let finalArray = Array.from(uniqueBusinesses.values()).slice(0, maxResults);
      
      // Secondary sorting hierarchy: No Website > Lowest Reviews > Lowest Rating
      finalArray.sort((a, b) => {
          let aNoWeb = (a.website === 'None') ? 1 : 0;
          let bNoWeb = (b.website === 'None') ? 1 : 0;
          
          if (aNoWeb !== bNoWeb) return bNoWeb - aNoWeb; // Missing website bubbles to top
          
          let aRev = parseInt(String(a.reviews).replace(/[^\d]/g, '')) || 0;
          if (String(a.reviews).toLowerCase().includes('k')) aRev = parseFloat(String(a.reviews).replace(/k/i,'')) * 1000;
          
          let bRev = parseInt(String(b.reviews).replace(/[^\d]/g, '')) || 0;
          if (String(b.reviews).toLowerCase().includes('k')) bRev = parseFloat(String(b.reviews).replace(/k/i,'')) * 1000;
          
          if (aRev !== bRev) return aRev - bRev; // Lowest review volume goes higher
          
          let aRat = parseFloat(a.rating) || 0;
          let bRat = parseFloat(b.rating) || 0;
          return aRat - bRat; // Lowest rating metric goes higher
      });

      return resolve({ businesses: finalArray });

    } catch (err) {
      // Ensures the promise physically resolves catching the exact exception code for diagnosis
      resolve({ error: `Script Crash: ${err.message} \n ${err.stack}` });
    }
  });
}

// ========== STANDALONE AUDIT ENGINE FOR LEAD ==========

async function performLeadAudit(business) {
    let score = 100;
    let issues = [];
    
    let rVal = parseFloat(business.rating) || 0;
    if (rVal > 0 && rVal < 4.0) {
        score -= 10;
        issues.push("Rating < 4");
    }
    
    let revStr = String(business.reviews || '');
    let revVal = 0;
    if (revStr.toLowerCase().includes('k')) revVal = parseFloat(revStr.replace(/k/i,'')) * 1000;
    else revVal = parseInt(revStr.replace(/[^\d]/g, ''), 10);
    
    if ((revVal > 0 && revVal < 50) || revStr === '-' || revStr === '0') {
        score -= 10;
        issues.push("Reviews < 50");
    }
    
    if (!business.website || business.website === 'None' || !business.website.startsWith('http')) {
        score -= 30;
        issues.push("No website");
        issues.push("Missing Title");
        issues.push("Missing Meta description");
        issues.push("Missing H1");
        issues.push("Missing Sitemap");
        issues.push("Missing robots.txt");
        issues.push("Missing alt tags");
        issues.push("No social links");
        score -= 50; // Deduction for missing website elements and social links
    } else {
        try {
            const response = await new Promise(resolve => {
                chrome.runtime.sendMessage({ action: 'fetchHTML', url: business.website }, resolve);
            });
            
            let hasSocialLinks = false;
            if (!response || response.error || !response.html) {
                issues.push("Website Unreachable");
                issues.push("Missing Title");
                issues.push("Missing Meta description");
                issues.push("Missing H1");
                issues.push("Missing Sitemap");
                issues.push("Missing robots.txt");
                issues.push("Missing alt tags");
                issues.push("No social links");
                score -= 70;
            } else {
                const html = response.html;
                const doc = new DOMParser().parseFromString(html, "text/html");
                
                if (!doc.querySelector('title') || doc.querySelector('title').innerText.trim() === '') {
                    score -= 5;
                    issues.push("Missing Title");
                }
                if (!doc.querySelector('meta[name="description"]')) {
                    score -= 5;
                    issues.push("Missing Meta description");
                }
                if (!doc.querySelector('h1')) {
                    score -= 5;
                    issues.push("Missing H1");
                }
                
                const imgs = Array.from(doc.querySelectorAll('img'));
                const badImgs = imgs.filter(i => !i.hasAttribute('alt'));
                if (badImgs.length > 0) {
                    score -= 5;
                    issues.push("Missing alt tags");
                }
                
                const socialDomains = ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'youtube.com', 'tiktok.com'];
                const links = Array.from(doc.querySelectorAll('a[href]'));
                for (const a of links) {
                    let h = a.getAttribute('href') || "";
                    if (!h) continue;
                    try {
                        let full = new URL(h, business.website).href;
                        let host = new URL(full).hostname.toLowerCase();
                        if (socialDomains.some(d => host.includes(d))) {
                            hasSocialLinks = true;
                            break;
                        }
                    } catch(e) {}
                }
                
                if (!hasSocialLinks) {
                    score -= 10;
                    issues.push("No social links");
                }
                
                try {
                    let rUrl = new URL('/robots.txt', business.website).href;
                    let rRes = await new Promise(res => chrome.runtime.sendMessage({ action: 'fetchHTML', url: rUrl }, res));
                    if (!rRes || rRes.error || rRes.html.trim().toLowerCase().startsWith('<!doctype') || rRes.html.includes('<html')) {
                        score -= 5;
                        issues.push("Missing robots.txt");
                    }
                } catch(e) {}
                
                try {
                    let sUrl = new URL('/sitemap.xml', business.website).href;
                    let sRes = await new Promise(res => chrome.runtime.sendMessage({ action: 'fetchHTML', url: sUrl }, res));
                    if (!sRes || sRes.error || (!sRes.html.includes('<urlset') && !sRes.html.includes('<sitemapindex'))) {
                        score -= 5;
                        issues.push("Missing Sitemap");
                    }
                } catch(e) {}
            }
        } catch(e) {
             score -= 20;
             issues.push("Engine failure on website");
        }
    }
    
    if (score < 0) score = 0;
    return { score, issues };
}

async function runLeadAudit(business, auditTd) {
    let { score, issues } = await performLeadAudit(business);
    
    auditTd.innerHTML = '';
    
    let scoreDiv = document.createElement('div');
    scoreDiv.textContent = `${score}/100`;
    scoreDiv.className = 'tag';
    scoreDiv.style.display = 'inline-block';
    
    if (score < 50) scoreDiv.classList.add('tag-red');
    else if (score <= 75) scoreDiv.classList.add('tag-yellow');
    else scoreDiv.classList.add('tag-green');
    
    auditTd.appendChild(scoreDiv);
    
    if (issues.length > 0) {
        let ul = document.createElement('ul');
        ul.style.paddingLeft = '16px';
        ul.style.marginTop = '4px';
        ul.style.fontSize = '0.75rem';
        ul.style.color = '#ff6b6b';
        ul.style.margin = '4px 0 0 0';
        
        issues.forEach(iss => {
            let li = document.createElement('li');
            li.textContent = iss;
            ul.appendChild(li);
        });
        
        auditTd.appendChild(ul);
    } else {
        let p = document.createElement('div');
        p.textContent = 'No issues';
        p.style.fontSize = '0.75rem';
        p.style.color = '#34d399';
        p.style.marginTop = '4px';
        auditTd.appendChild(p);
    }
    
    return issues;
}
