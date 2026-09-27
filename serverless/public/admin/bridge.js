// Owner page bridge: the CMS UI (admin/app.js) calls the existing auth client.
window.financePsuAuthorizedFetch = (url, init) => window.PSU.apiFetch(url, init);
