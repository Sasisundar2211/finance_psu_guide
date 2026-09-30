// LOCAL UI TEST TOOL ONLY: resource/paper/student routes of the fake owner API (filled in per tab).
// Anything unknown is a 404, which the owner page reports as "not available" for 0009 features.
export async function handle({ res, fail }) {
  return fail(res, 404, 'NOT_FOUND', 'Not found');
}
