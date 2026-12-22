// "Try the demo app on your phone": how a visitor adds the demo to their
// Home Screen, where it opens full screen like any app. A sheet offers it
// once, when a phone visitor taps Try the demo, and the footer has it any
// time after. The two dialogs are in index.html.
//
// Android browsers can bring up their own Install box from a button here:
// window.installBox, kept by js/start.js while the browser offers one.
// Chrome may hold it back until a visitor has tapped and spent about 30
// seconds on the page, so a quick one gets written steps, and the button
// joins them if the box comes while they are open. An iPhone has none.

import { fromHomeScreen, installOffered } from "./client.js";

const $ = (id) => document.getElementById(id);

// Whose steps to show, or null where the guide stays away: computers and
// tablets (an iPad says it is a Mac or an iPad, an Android tablet leaves
// out "Mobile"), and a page framed by another, since the phone would add
// the outer page. Pure, Node-tested.
export function phoneKind(userAgent, framed) {
  if (framed) return null;
  if (/iPhone|iPod/.test(userAgent)) return "iphone";
  if (/Android.*Mobile/.test(userAgent)) return "android";
  return null;
}

// The words and buttons that depend on the box.
function showWays() {
  $("install-how").textContent = window.installBox ? "Add it to my phone" : "Show me how";
  $("install-now").hidden = !window.installBox;
}

function showSteps() {
  $("install-offer").close();
  if (!$("install-steps").open) $("install-steps").showModal();
}

function showAdded() {
  $("install-steps").close();
  $("install-title").textContent = "Nest Demo is on its way";
  $("install-text").textContent = "Look for it on your Home Screen in a few seconds, and open it from there.";
  $("install-how").hidden = true;
  $("install-again").hidden = true;
  if (!$("install-offer").open) $("install-offer").showModal();
}

// Each box can be shown once; after a Cancel, Chrome may offer a new one.
async function askBrowser() {
  const box = window.installBox;
  window.installBox = null;
  showWays();
  try {
    await box.prompt();
    if ((await box.userChoice).outcome === "accepted") showAdded();
  } catch {
    showSteps(); // the box didn't open
  }
}

// Sets the guide up on a phone's browser. `enter` opens the demo. Returns
// what Try the demo should do: the sheet the first time, then straight in.
export function setUpInstall(enter) {
  const kind = phoneKind(navigator.userAgent, window.top !== window);
  if (!kind || fromHomeScreen()) return enter;

  $("install-iphone").hidden = kind !== "iphone";
  $("install-android").hidden = kind !== "android";
  if (kind === "android") $("install-browsers").textContent = "Chrome";
  showWays();
  window.addEventListener("beforeinstallprompt", showWays); // after start.js has kept it
  // added from Chrome's own menu, by the written steps
  window.addEventListener("appinstalled", () => {
    if ($("install-steps").open) showAdded();
  });

  const how = () => (window.installBox ? askBrowser() : showSteps());
  $("install-how").addEventListener("click", how);
  $("install-now").addEventListener("click", askBrowser);
  $("install-again").hidden = false;
  $("install-again").addEventListener("click", how);
  $("install-copy").addEventListener("click", async () => {
    const link = location.origin + location.pathname;
    try {
      await navigator.clipboard.writeText(link);
      $("install-copy").textContent = "Copy the link ✓";
    } catch {
      $("install-copy").replaceWith(`Copy ${link}`); // to copy by hand
    }
  });
  for (const button of document.querySelectorAll(".install-skip")) {
    button.addEventListener("click", () => {
      button.closest("dialog").close();
      if ($("app-view").hidden) enter(); // the footer's visitor is in already
    });
  }
  return () => (installOffered() ? enter() : $("install-offer").showModal());
}
