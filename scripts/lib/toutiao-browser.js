'use strict';

const fs = require('node:fs');
const path = require('node:path');

function toutiaoArticleId(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !['www.toutiao.com', 'toutiao.com', 'm.toutiao.com'].includes(url.hostname)) {
      return null;
    }
    return /^\/article\/(\d+)\/?$/.exec(url.pathname)?.[1] || null;
  } catch {
    return null;
  }
}

function loadChromium() {
  const siblingSkill = path.resolve(__dirname, '../../../news-to-markdown-skill');
  try {
    return require(require.resolve('playwright', { paths: [__dirname, siblingSkill] })).chromium;
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    throw new Error('头条浏览器回退需要 Playwright，请安装 news-to-markdown-skill 及其依赖。');
  }
}

async function launchArticleBrowser() {
  const browserStore = path.resolve(__dirname, '../../browser-runtime');
  const hasSkillBrowser = fs.existsSync(browserStore);
  if (hasSkillBrowser && !process.env.PLAYWRIGHT_BROWSERS_PATH) {
    process.env.PLAYWRIGHT_BROWSERS_PATH = browserStore;
  }
  const chromium = loadChromium();
  const options = process.platform === 'darwin' && !hasSkillBrowser ? { channel: 'msedge' } : {};
  try {
    return await chromium.launch(options);
  } catch (error) {
    // Some macOS execution sandboxes reject Chromium's Mach port rendezvous.
    if (!hasSkillBrowser || process.platform !== 'darwin' ||
        !/bootstrap_check_in.*MachPortRendezvousServer.*Permission denied/.test(error.message)) {
      throw new Error('无法启动头条正文提取浏览器：' + error.message.split('\n')[0]);
    }
    return chromium.launch({ args: ['--single-process', '--no-zygote'] });
  }
}

function escapeHtml(text) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function captureToutiaoHtml(sourceUrl) {
  const articleId = toutiaoArticleId(sourceUrl);
  if (!articleId) throw new Error('无效的头条文章链接');
  const canonicalUrl = `https://www.toutiao.com/article/${articleId}/`;
  const browser = await launchArticleBrowser();
  try {
    const page = await browser.newPage();
    await page.goto(sourceUrl, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForFunction(() => {
      const body = document.querySelector('article');
      return document.querySelector('h1')?.innerText.trim() &&
        body?.querySelectorAll('p').length >= 2 && body.innerText.trim().length >= 80;
    }, undefined, { timeout: 15000 });
    if (toutiaoArticleId(page.url()) !== articleId) {
      throw new Error('浏览器跳转到了其他页面，无法确认正文属于原文章。');
    }
    const article = await page.evaluate(() => ({
      title: document.querySelector('h1').innerText.trim(),
      paragraphs: Array.from(document.querySelectorAll('article p'), p => p.innerText.trim()).filter(Boolean)
    }));
    if (!article.title || article.paragraphs.length < 2 || article.paragraphs.join('').length < 80) {
      throw new Error('浏览器没有提取到足够的头条正文。');
    }

    const title = escapeHtml(article.title);
    const paragraphs = article.paragraphs.map(text => `<p>${escapeHtml(text)}</p>`).join('\n');
    return `<!doctype html><html lang="zh"><meta charset="utf-8"><title>${title}</title><body><h1>${title}</h1><article>\n${paragraphs}\n</article><p><a href="${canonicalUrl}">原文链接</a></p></body></html>\n`;
  } finally {
    await browser.close();
  }
}

module.exports = { captureToutiaoHtml, toutiaoArticleId };
