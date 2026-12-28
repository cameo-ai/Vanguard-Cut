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
  let flushing = false;
  const flush = async reason => {
    if (flushing) return;
    flushing = true;
    try { await coordinator.flush({ reason }); }
    catch (error) { try { onError(error, reason); } catch { /* Isolate lifecycle callbacks. */ } }
    finally { flushing = false; }
  };
  const onVisibility = () => { if (documentRef?.visibilityState === 'hidden') void flush('document-hidden'); };
  const onPageHide = () => { void flush('page-hide'); };
  const onBeforeUnload = () => { void flush('before-unload'); };
  const onDesktopClose = async () => {
    try { await coordinator.flush({ reason: 'desktop-window-close' }); }
    catch (error) { try { onError(error, 'desktop-window-close'); } catch {} }
    finally { desktopBridge?.confirmFlushComplete?.(); }
  };
  documentRef?.addEventListener?.('visibilitychange', onVisibility);
  windowRef?.addEventListener?.('pagehide', onPageHide);
  windowRef?.addEventListener?.('beforeunload', onBeforeUnload);
  const removeDesktopListener = desktopBridge?.onFlushBeforeClose?.(onDesktopClose);
  let appStateHandle;
  if (appPlugin?.addListener) {
    Promise.resolve(appPlugin.addListener('appStateChange', state => {
      if (!state?.isActive) void flush('native-app-background');
    })).then(handle => { appStateHandle = handle; }).catch(error => {
      try { onError(error, 'register-native-lifecycle'); } catch {}
    });
  }
  return () => {
    documentRef?.removeEventListener?.('visibilitychange', onVisibility);
    windowRef?.removeEventListener?.('pagehide', onPageHide);
    windowRef?.removeEventListener?.('beforeunload', onBeforeUnload);
    removeDesktopListener?.();
    appStateHandle?.remove?.();
  };
}