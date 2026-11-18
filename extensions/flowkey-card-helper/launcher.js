document.querySelector("#launch").addEventListener("click", async () => {
  try {
    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true,
    });
    if (!tab?.id || !tab.url?.startsWith("https://aicodelink.top/"))
      throw new Error(
        "请先打开并登录 https://aicodelink.top/dashboard/overview，再点击扩展。",
      );
    await chrome.tabs.create({
      url: chrome.runtime.getURL(`helper.html?target=${tab.id}`),
    });
    window.close();
  } catch (error) {
    document.querySelector("#error").textContent = error.message;
  }
});
