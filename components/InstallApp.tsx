"use client";

import { useEffect, useState } from "react";
import { DownloadIcon, XIcon } from "./Icons";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallApp() {
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIsIos(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

    function onBeforeInstall(event: Event) {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    }
    function onInstalled() {
      setInstalled(true);
      setPromptEvent(null);
      setShowHelp(false);
    }

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return null;

  async function handleClick() {
    if (promptEvent) {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      if (choice.outcome === "accepted") setInstalled(true);
      else setPromptEvent(null);
      return;
    }
    setShowHelp(true);
  }

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="flex w-full items-center gap-2 border-t border-slate-100 px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        <DownloadIcon className="h-4 w-4" />
        Install app
      </button>

      {showHelp ? (
        <div className="fixed inset-0 z-[70] flex items-center justify-center px-4 py-6">
          <button
            type="button"
            aria-label="Close install instructions"
            className="absolute inset-0 bg-slate-900/60"
            onClick={() => setShowHelp(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-title"
            className="relative w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-left shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="install-title" className="text-lg font-semibold text-slate-900">
                  Install VIP Motors Title Tracker
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Adds the app to your home screen or desktop. It opens full screen and keeps you signed in.
                </p>
              </div>
              <button
                type="button"
                className="icon-button shrink-0"
                onClick={() => setShowHelp(false)}
                aria-label="Close"
              >
                <XIcon className="h-4 w-4" />
              </button>
            </div>

            <ol className="mt-4 space-y-3 text-sm text-slate-700">
              {isIos ? (
                <>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">1.</span>
                    Open this page in Safari.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">2.</span>
                    Tap the Share button, then choose <span className="font-semibold">Add to Home Screen</span>.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">3.</span>
                    Tap <span className="font-semibold">Add</span>. The VIP Motors icon appears on your home screen.
                  </li>
                </>
              ) : (
                <>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">1.</span>
                    Open the browser menu (⋮ or ⋯) in Chrome, Edge or Safari.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">2.</span>
                    Choose <span className="font-semibold">Install app</span> or{" "}
                    <span className="font-semibold">Add to Dock</span>.
                  </li>
                  <li className="flex gap-2">
                    <span className="font-semibold text-brand-600">3.</span>
                    Confirm. The app launches in its own window with the VIP Motors icon.
                  </li>
                </>
              )}
            </ol>

            <p className="mt-5 rounded-lg bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
              This installs the web app from your browser. It is not downloaded from the App Store or Google Play.
            </p>

            <div className="mt-5 flex justify-end">
              <button type="button" className="btn-primary" onClick={() => setShowHelp(false)}>
                Got it
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
