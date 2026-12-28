// node --test worker/ (mise run test): who gets Markdown, and what the Worker answers them
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { pageOf } from './index.js';
import { agentOf, markdownReason } from './agents.js';

const UA = {
  chrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
  googlebot: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  bingbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36',
  applebot: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.1.1 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)',
  preview: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  traefik: 'Traefik health check',
  gptbot: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)',
  chatgptUser: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot',
  claudeUser: 'Claude-User (claude-code/2.0.14; +https://support.anthropic.com/)',
  perplexity: 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)',
  meta: 'meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
};

test('AI agents are named, browsers, search engines and link previews are not', () => {
  assert.equal(agentOf(UA.gptbot), 'GPTBot');
  assert.equal(agentOf(UA.chatgptUser), 'ChatGPT-User');
  assert.equal(agentOf(UA.claudeUser), 'Claude-User');
  assert.equal(agentOf(UA.perplexity), 'PerplexityBot');
  assert.equal(agentOf(UA.meta), 'meta-externalagent');
  for (const name of ['chrome', 'googlebot', 'bingbot', 'applebot', 'preview', 'slack', 'traefik']) {
    assert.equal(agentOf(UA[name]), null, name);
  }
  assert.equal(agentOf(''), null);
  assert.equal(agentOf(undefined), null);
});

const ask = (headers = {}, cf) => Object.assign(new Request('https://lynxdb.org/blog/', { headers }), cf ? { cf } : {});

test('an Accept header that ranks Markdown first asks for it', () => {
  assert.equal(markdownReason(ask({ accept: 'text/markdown' })), 'accept');
  assert.equal(markdownReason(ask({ accept: 'text/markdown, text/html;q=0.9' })), 'accept');
  assert.equal(markdownReason(ask({ accept: 'text/html, text/markdown;q=0.5' })), null);
  assert.equal(markdownReason(ask({ accept: 'text/markdown;q=0' })), null);
  assert.equal(markdownReason(ask({ accept: 'text/html,application/xhtml+xml,*/*;q=0.8', 'user-agent': UA.chrome })), null);
  assert.equal(markdownReason(ask({ 'user-agent': UA.chrome }, { verifiedBotCategory: 'AI Crawler' })), 'verified');
  assert.equal(markdownReason(ask({ 'user-agent': UA.googlebot }, { verifiedBotCategory: 'Search Engine Crawler' })), null);
});

test('the home page and blog pages map to their Markdown copies, files do not', () => {
  assert.deepEqual(pageOf('/'), { page: '/', markdown: '/index.md' });
  assert.deepEqual(pageOf('/blog'), { page: '/blog/', markdown: '/blog.md' });
  assert.deepEqual(pageOf('/blog/'), { page: '/blog/', markdown: '/blog.md' });
  assert.deepEqual(pageOf('/blog/lynxdb-on-jsonbench'), { page: '/blog/lynxdb-on-jsonbench/', markdown: '/blog/lynxdb-on-jsonbench.md' });
  for (const path of ['/index.html', '/site.css', '/blog/feed.xml', '/blog/lynxdb-on-jsonbench.md', '/blog/lynxdb-on-jsonbench/thumb.png', '/blog/a/b/']) {
    assert.equal(pageOf(path), null, path);
  }
});

test('author profiles have Markdown copies', () => {
  assert.equal(pageOf('/blog/@evgenii.orlov.md'), null);
  for (const suffix of ['', '/']) {
    assert.deepEqual(pageOf('/blog/@evgenii.orlov' + suffix), {
      page: '/blog/@evgenii.orlov/', markdown: '/blog/@evgenii.orlov.md',
    });
  }
});

// the assets: every blog page and its Markdown copy, the rest 404
const FILES = {
  '/': ['<!doctype html><title>LynxDB</title>', 'text/html'],
  '/index.md': ['# LynxDB', 'text/markdown'],
  '/blog/': ['<!doctype html><title>Blog</title>', 'text/html'],
  '/blog.md': ['# LynxDB blog', 'text/markdown'],
  '/blog/lynxdb-on-jsonbench/': ['<!doctype html><title>Post</title>', 'text/html'],
  '/blog/lynxdb-on-jsonbench.md': ['# Fourteen blocks of 61,246', 'text/markdown'],
  '/blog/%40evgenii.orlov/': ['<title>Evgenii Orlov</title>', 'text/html'],
  '/blog/%40evgenii.orlov.md': ['# Evgenii Orlov', 'text/markdown'],
  '/blog/feed.xml': ['<feed/>', 'application/xml'],
  '/blog/no-copy/': ['<!doctype html><title>No copy</title>', 'text/html'],
};
const env = {
  ASSETS: {
    fetch: async request => {
      const file = FILES[new URL(request.url).pathname];
      return file ? new Response(file[0], { headers: { 'content-type': file[1] } }) : new Response('not found', { status: 404 });
    },
  },
};
const get = (path, headers) => worker.fetch(new Request(`https://lynxdb.org${path}`, { headers }), env);

test('author URLs fetch encoded asset keys without exposing an asset redirect', async () => {
  for (const prefix of ['@', '%40']) {
    const path = '/blog/' + prefix + 'evgenii.orlov';
    const html = await get(path + '/', { 'user-agent': UA.googlebot });
    assert.equal(html.status, 200);
    assert.match(html.headers.get('link'), /@evgenii\.orlov\.md>/);
    assert.equal(await html.text(), '<title>Evgenii Orlov</title>');
    const markdown = await get(path + '/', { accept: 'text/markdown' });
    assert.equal(markdown.headers.get('link'), '<https://lynxdb.org/blog/@evgenii.orlov/>; rel="canonical"');
    assert.equal(await markdown.text(), '# Evgenii Orlov');
    assert.equal(await (await get(path + '.md')).text(), '# Evgenii Orlov');
  }
  const redirect = await get('/blog/@evgenii.orlov?ref=blog');
  assert.equal(redirect.headers.get('location'), 'https://lynxdb.org/blog/@evgenii.orlov/?ref=blog');
});

test('an AI agent reads a blog page as Markdown at the page address', async () => {
  const response = await get('/blog/lynxdb-on-jsonbench/', { 'user-agent': UA.gptbot });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(response.headers.get('vary'), 'Accept, User-Agent');
  assert.equal(response.headers.get('link'), '<https://lynxdb.org/blog/lynxdb-on-jsonbench/>; rel="canonical"');
  assert.equal(await response.text(), '# Fourteen blocks of 61,246');

  const list = await get('/blog/', { 'user-agent': UA.claudeUser });
  assert.equal(await list.text(), '# LynxDB blog');
  assert.equal(list.headers.get('link'), '<https://lynxdb.org/blog/>; rel="canonical"');

  const home = await get('/', { accept: 'text/markdown' });
  assert.equal(home.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.equal(home.headers.get('link'), '<https://lynxdb.org/>; rel="canonical"');
  assert.equal(await home.text(), '# LynxDB');
});

test('browsers and search engines read the HTML, which names its Markdown copy and llms.txt', async () => {
  for (const ua of [UA.chrome, UA.googlebot, UA.bingbot]) {
    const response = await get('/blog/lynxdb-on-jsonbench/', { 'user-agent': ua });
    assert.equal(response.headers.get('content-type'), 'text/html');
    assert.equal(response.headers.get('vary'), 'Accept, User-Agent');
    assert.equal(response.headers.get('link'), '<https://lynxdb.org/blog/lynxdb-on-jsonbench.md>; rel="alternate"; type="text/markdown", <https://lynxdb.org/llms.txt>; rel="describedby"');
  }
  const home = await get('/', { 'user-agent': UA.chrome });
  assert.equal(home.headers.get('content-type'), 'text/html');
  assert.match(home.headers.get('link'), /^<https:\/\/lynxdb\.org\/index\.md>; rel="alternate"/);
});

test('files, pages without a copy and other methods pass through untouched', async () => {
  const feed = await get('/blog/feed.xml', { 'user-agent': UA.gptbot });
  assert.equal(feed.headers.get('content-type'), 'application/xml');
  assert.equal(feed.headers.get('vary'), null);
  const noCopy = await get('/blog/no-copy/', { 'user-agent': UA.gptbot });
  assert.equal(await noCopy.text(), '<!doctype html><title>No copy</title>');
  const post = await worker.fetch(new Request('https://lynxdb.org/blog/', { method: 'POST', headers: { 'user-agent': UA.gptbot } }), env);
  assert.equal(post.headers.get('content-type'), 'text/html');
});

test('every standalone page has a canonical page and Markdown copy', () => {
  for (const slug of ['brand', 'privacy', 'cookies', 'code-of-conduct', 'trademark']) {
    const path = '/' + slug;
    for (const suffix of ['', '/']) assert.deepEqual(pageOf(path + suffix), { page: path + '/', markdown: path + '.md' });
    assert.equal(pageOf(path + '.md'), null);
  }
});

test('browser analytics needs a current, explicit opt-in on each HTML request', async () => {
  const name = '__Host-lynxdb-consent=';
  for (const value of ['', 'v1-none', 'v1-theme', 'v0-all', 'v1-all-other', 'v1-analytics', 'v1-all']) {
    const res = await get('/', { cookie: 'other=abc; ' + name + value + '; last=x' });
    const allowed = value === 'v1-analytics' || value === 'v1-all';
    assert.match(res.headers.get('cache-control'), /private, no-store/);
    assert.equal(res.headers.get('cache-control').includes('no-transform'), !allowed);
    assert.equal(res.headers.has('content-security-policy'), !allowed);
  }
});
