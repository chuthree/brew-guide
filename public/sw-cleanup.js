// cleanupOutdatedCaches 只清理预缓存；旧的动态数据缓存需单独移除。
self.addEventListener('activate', event => {
  event.waitUntil(
    Promise.all(
      ['cross-origin', 'static-data-assets'].map(name => caches.delete(name))
    )
  );
});
