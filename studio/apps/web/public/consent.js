// Microsoft Entra returns here after an administrator answers a permission request. Tell the Studio, then close. When it
// has another request, it sends this window there instead.
const answer = new URLSearchParams(location.search);
const ok = answer.get('admin_consent')?.toLowerCase() === 'true' || Boolean(answer.get('scope'));
window.opener?.postMessage({ type: 'consent', ok }, location.origin);
if (!ok || answer.get('state') !== 'more') window.close();
