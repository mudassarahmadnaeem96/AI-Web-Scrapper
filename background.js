chrome.action.onClicked.addListener((tab) => {
  chrome.tabs.create({ url: 'popup.html' });
});

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === 'generateAI' && request.prompt) {
    handleAIGeneration(request.prompt).then(sendResponse);
    return true;
  }
  
  if (request.action === 'fetchHTML' && request.url) {
    fetch(request.url)
      .then(response => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.text();
      })
      .then(html => sendResponse({ html }))
      .catch(err => sendResponse({ error: err.message }));
    return true; // Indicates async response
  }
  
  if (request.action === 'testOllama') {
     fetch('http://127.0.0.1:11434/api/tags')
       .then(r => r.json())
       .then(data => sendResponse({ success: true, tags: data.models }))
       .catch(err => sendResponse({ success: false, error: err.message }));
     return true;
  }
  
  if (request.action === 'setProxy' && request.config) {
     let cfg = {
        mode: "fixed_servers",
        rules: {
          singleProxy: {
            scheme: request.config.scheme || 'http',
            host: request.config.host,
            port: parseInt(request.config.port)
          },
          bypassList: ["127.0.0.1", "localhost"]
        }
     };
     currentProxyAuth = { username: request.config.username, password: request.config.password };
     chrome.proxy.settings.set({ value: cfg, scope: 'regular' }, () => {
         // Some browser policies may block proxy setting
         if (chrome.runtime.lastError) sendResponse({ success: false, error: chrome.runtime.lastError.message });
         else sendResponse({ success: true });
     });
     return true;
  }
  
  if (request.action === 'clearProxy') {
     currentProxyAuth = null;
     chrome.proxy.settings.clear({ scope: 'regular' }, () => {
         sendResponse({ success: true });
     });
     return true;
  }
});

let currentProxyAuth = null;
chrome.webRequest.onAuthRequired.addListener(
  (details) => {
    if (currentProxyAuth && currentProxyAuth.username) {
       return {
          authCredentials: {
             username: currentProxyAuth.username,
             password: currentProxyAuth.password
          }
       };
    }
  },
  { urls: ["<all_urls>"] },
  ["blocking"]
);

async function handleAIGeneration(prompt) {
  try {
    const response = await fetch('http://127.0.0.1:11434/api/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        model: 'llama3:8b', // Uses the standard model format; make sure this is installed
        prompt: prompt,
        stream: false
      })
    });

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    return { data };
  } catch (error) {
    console.error('Fetch error in background script:', error);
    return { error: 'Ollama not running or blocked' + (error.message ? `\nDetails: ${error.message}` : '') };
  }
}
