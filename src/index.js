export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '');

    if (path === '/RSVP' || path === '/rsvp') {
      const rsvpUrl = new URL('/rsvp.html', request.url);
      return env.ASSETS.fetch(new Request(rsvpUrl, request));
    }

    return env.ASSETS.fetch(request);
  }
};
