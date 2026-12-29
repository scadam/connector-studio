// A supplier sends people back here after they signed in there. Tell the Studio, then close. Some suppliers cut the
// connection to the window that opened this one, so the answer goes to every window of the Studio. Only the one that
// asked knows what to do with it.
const channel = new BroadcastChannel('signed-in');
channel.postMessage(Object.fromEntries(new URLSearchParams(location.search)));
channel.close();
history.replaceState(null, '', location.pathname);
window.close();
