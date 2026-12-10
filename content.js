(() => {
  const existing = document.getElementById("ark-translate-host");

  if (existing) {
    existing.remove();
    return;
  }

  const host = document.createElement("div");
  host.id = "ark-translate-host";

  Object.assign(host.style, {
    position: "fixed",
    top: "80px",
    right: "24px",
    width: "340px",
    height: "420px",
    zIndex: "2147483647",
    borderRadius: "16px",
    overflow: "hidden",
    boxShadow: "0 12px 40px #0005"
  });

  const frame = document.createElement("iframe");

  const panelUrl = new URL(
    chrome.runtime.getURL("panel.html")
  );

  panelUrl.searchParams.set(
    "parentOrigin",
    window.location.origin
  );

  frame.src = panelUrl.href;
  frame.title = "ARK Translate";
  frame.setAttribute("allow", "translator; language-detector; microphone");

  Object.assign(frame.style, {
    width: "100%",
    height: "100%",
    border: "0"
  });

  host.appendChild(frame);
  document.body.appendChild(host);

  const expectedOrigin = panelUrl.origin;

  const cleanup = () => {
    host.remove();
    window.removeEventListener("message", handleMessage);
  };

  const handleMessage = (event) => {
    if (!chrome.runtime?.id || !host.isConnected) {
      cleanup();
      return;
    }
    if (event.source !== frame.contentWindow) return;
    if (!host.isConnected) return;

    

    if (event.origin !== expectedOrigin) return;

    const data = event.data;

    if (!data || typeof data !== "object") return;

    if (!["ARK_CLOSE", "ARK_MINIMIZE", "ARK_DRAG"].includes(data.type)) {
      return;
    }

    if (
      data.type === "ARK_MINIMIZE" &&
      typeof data.minimized !== "boolean"
    ) {
      return;
    }

    if (data.type === "ARK_DRAG") {
      if (
        !Number.isFinite(data.dx) ||
        !Number.isFinite(data.dy)
      ) {
        return;
      }

      if (
        Math.abs(data.dx) > 10000 ||
        Math.abs(data.dy) > 10000
      ) {
        return;
      }
    }

    if (data.type === "ARK_CLOSE") {
      host.remove();
      window.removeEventListener("message", handleMessage);
    }

    if (data.type === "ARK_MINIMIZE") {
      host.style.height = data.minimized ? "44px" : "420px";
    }

    if (data.type === "ARK_DRAG") {
      const rect = host.getBoundingClientRect();

      host.style.right = "auto";
      host.style.left = Math.max(0, Math.min(
        window.innerWidth - host.offsetWidth,
        rect.left + data.dx
      )) + "px";

      host.style.top = Math.max(0, Math.min(
        window.innerHeight - host.offsetHeight,
        rect.top + data.dy
      )) + "px";
    }
  };

  window.addEventListener("message", handleMessage);

  const handleShortcut = (event) => {

    if (!host.isConnected) {
      chrome.runtime.onMessage.removeListener(handleShortcut);
      return;
    }

    if (event?.type !== "ARK_TOGGLE_MINIMIZE") return;

    frame.contentWindow.postMessage(
      { type: "ARK_TOGGLE_MINIMIZE" },
      expectedOrigin
    );
  };

  chrome.runtime.onMessage.addListener(handleShortcut);

})();
