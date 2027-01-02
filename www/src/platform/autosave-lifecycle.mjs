/** Bind app lifecycle events to the platform-neutral autosave coordinator. */
export function bindAutosaveLifecycle({
  coordinator,
  documentRef = globalThis.document,
  windowRef = globalThis.window,
  appPlugin = globalThis.Capacitor?.Plugins?.App,
  desktopBridge = globalThis.vanguardDesktop?.autosave,
  onError = () => {},
} = {}) {
  if (!coordinator || typeof coordinator.flush !== 'function') throw new TypeError('A valid autosave coordinator is required.');
  let flushPromise = null;
  const flush = reason => {
    // Share an in-flight flush with every lifecycle trigger. In particular,
    // desktop close must await a background flush instead of acknowledging
    // an undefined "already flushing" result.
    if (flushPromise) return flushPromise;
    flushPromise = (async () => {
      try {
        await coordinator.flush({ reason });
        return true;
      } catch (error) {
        try { onError(error, reason); } catch { /* Isolate lifecycle callbacks. */ }
        return false;
      } finally {
        flushPromise = null;
      }
    })();
    return flushPromise;
  };
  const onVisibility = () => { if (documentRef?.visibilityState === 'hidden') void flush('document-hidden'); };
  const onPageHide = () => { void flush('page-hide'); };
  const onBeforeUnload = () => { void flush('before-unload'); };
  const onDesktopClose = async () => {
    try {
      const flushed = await flush('desktop-window-close');
      if (flushed) desktopBridge?.confirmFlushComplete?.();
    } catch (error) {
      try { onError(error, 'desktop-window-close'); } catch {}
      // Do not acknowledge a failed flush. Electron retains its bounded
      // shutdown timeout as the final escape hatch if persistence cannot recover.
    }
  };
  documentRef?.addEventListener?.('visibilitychange', onVisibility);
  windowRef?.addEventListener?.('pagehide', onPageHide);
  windowRef?.addEventListener?.('beforeunload', onBeforeUnload);
  const removeDesktopListener = desktopBridge?.onFlushBeforeClose?.(onDesktopClose);
  let appStateHandle;
  let disposed = false;
  if (appPlugin?.addListener) {
    Promise.resolve(appPlugin.addListener('appStateChange', state => {
      if (!state?.isActive) void flush('native-app-background');
    })).then(handle => {
      if (disposed) void handle?.remove?.();
      else appStateHandle = handle;
    }).catch(error => {
      if (!disposed) {
        try { onError(error, 'register-native-lifecycle'); } catch {}
      }
    });
  }
  return () => {
    if (disposed) return;
    disposed = true;
    documentRef?.removeEventListener?.('visibilitychange', onVisibility);
    windowRef?.removeEventListener?.('pagehide', onPageHide);
    windowRef?.removeEventListener?.('beforeunload', onBeforeUnload);
    removeDesktopListener?.();
    appStateHandle?.remove?.();
  };
}