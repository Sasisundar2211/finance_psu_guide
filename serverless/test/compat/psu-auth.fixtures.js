// HARNESS ONLY (never deployed): PSU.apiFetch serves local synthetic fixtures by id.
window.PSU = { apiFetch: (url) => {
  const map = { "11111111-1111-4111-8111-111111111111": "jpx", "22222222-2222-4222-8222-222222222222": "dct",
                "33333333-3333-4333-8333-333333333333": "jbig2" };
  const id = (url.match(/[0-9a-f-]{36}/) || [])[0];
  return map[id] ? fetch(`/fixtures/${map[id]}.pdf`) : Promise.resolve(new Response("{}", { status: 404 }));
} };
