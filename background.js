chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;

  let url;

  try {
    url = new URL(tab.url || "");
  } catch {
    url = null;
  }

  const supported =
    url &&
    ["http:", "https:"].includes(url.protocol) &&
    url.hostname !== "chromewebstore.google.com" &&
    !(url.hostname === "chrome.google.com" &&
      url.pathname.startsWith("/webstore"));

  if (!supported) {
    await chrome.action.setBadgeText({
      tabId: tab.id,
      text: "!"
    });

    await chrome.action.setBadgeBackgroundColor({
      tabId: tab.id,
      color: "#d97706"
    });

    await chrome.action.setTitle({
      tabId: tab.id,
      title: "Pagina protegida pelo navegador."
    });

    return;
  }

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"]
    });

    await chrome.action.setBadgeText({
      tabId: tab.id,
      text: ""
    });

    await chrome.action.setTitle({
      tabId: tab.id,
      title: "ARK Translate"
    });

  } catch (error) {
    await chrome.action.setBadgeText({
      tabId: tab.id,
      text: "!"
    });

    await chrome.action.setTitle({
      tabId: tab.id,
      title: "Painel indisponivel. Atualize a pagina."
    });
  }
});


/* ARK-TRN-0093 */

chrome.commands.onCommand.addListener(async (command) => {

  if (command !== "ark-toggle-panel") return;

  try {

    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true
    });

    if (!tab?.id) return;

    await chrome.tabs.sendMessage(tab.id, {
      type: "ARK_TOGGLE_MINIMIZE"
    });

  } catch {
    // Panel is not open.
  }
});
