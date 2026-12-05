chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (msg && msg.type === 'AVA007_OPEN_SIDEPANEL' && chrome.sidePanel && chrome.sidePanel.open) {
    const winId = sender && sender.tab ? sender.tab.windowId : undefined;
    if (winId !== undefined) {
      chrome.sidePanel.open({ windowId: winId }).catch(() => {});
    }
  }
});
