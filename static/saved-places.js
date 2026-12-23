// Runs before the home page paints. When jobs or cities are saved on this device it
// marks the page, so the look for a first visit doesn't flash by before they load.
try {
  const saved = ['rentToolJobs.v1', 'rentToolComparison.v1'].map((key) =>
    localStorage.getItem(key)
  );
  if (saved.some((value) => /"(jobs|entries)":\[\{/.test(value ?? '')))
    document.documentElement.dataset.saved = 'true';
} catch {
  // Storage can be blocked; the page still works.
}
