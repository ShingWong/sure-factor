// SPDX-License-Identifier: MIT
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Browser } from 'playwright'
import ts from 'typescript'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { introspectSchemaFromDdl } from '../introspect.js'
import { generateClientComponent } from '../generate-client.js'

/**
 * Browser-backed evidence for the generated menu's SVG allowlist: the module
 * runs its real XML parse and DOM import in Chromium, not a mocked DOM.
 */
describe('E2E: generated menu SVG icon allowlist', () => {
  let browser: Browser
  let tmpDir: string
  let htmlPath: string

  beforeAll(async () => {
    const { chromium } = await import('playwright')
    browser = await chromium.launch({ headless: true })

    const schema = introspectSchemaFromDdl('CREATE TABLE t (id UUID PRIMARY KEY);')
    const generated = generateClientComponent(schema, {
      tier: 'prototype',
      component: 'horizontal-icon-menu',
      exportName: 'NavMenu',
    })
    const js = ts.transpileModule(generated.module, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText

    tmpDir = mkdtempSync(join(tmpdir(), 'sure-factor-menu-icons-'))
    htmlPath = join(tmpDir, 'menu.html')
    writeFileSync(htmlPath, `<!DOCTYPE html>
<!-- SPDX-License-Identifier: MIT -->
<html lang="en">
<head><meta charset="utf-8"><title>menu icons</title></head>
<body>
<div id="app"></div>
<script type="module">
${js}
const NS = 'http://www.w3.org/2000/svg'
const safeIcon = '<svg xmlns="' + NS + '" viewBox="0 0 24 24"><path d="M1 2 L3 4" fill="currentColor" stroke-width="2"/></svg>'
const dirtyIcon = '<svg xmlns="' + NS + '" viewBox="0 0 24 24" id="bad-id" style="fill:red" onload="alert(1)">' +
  '<style>path{fill:red}</style>' +
  '<use href="#x"/>' +
  '<image href="x" width="1" height="1"/>' +
  '<path id="bad-path" style="fill:red" d="M1 2" fill=" javascript:alert(1)" stroke="url(#grad)" aria-label="ok" onclick="alert(1)">' +
  '<a href="javascript:alert(1)">x</a>' +
  '</path>' +
  '<foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>' +
  '<animate attributeName="x" to="1"/>' +
  '</svg>'
document.getElementById('app').appendChild(renderMenu({
  label: 'Probe menu',
  items: [
    { id: 'safe', label: 'Safe', title: 'Safe', icon: safeIcon },
    { id: 'clean', label: 'Clean', title: 'Clean', icon: dirtyIcon },
  ],
}))
</script>
</body>
</html>
`)
  }, 30000)

  afterAll(async () => {
    if (browser) await browser.close()
    if (tmpDir) rmSync(tmpDir, { recursive: true, force: true })
  })

  it('preserves safe geometry and strips active or unexpected SVG content', { timeout: 20000 }, async () => {
    const page = await browser.newPage()
    try {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto(pathToFileURL(htmlPath).href)
      await page.waitForSelector('#app nav')
      const result = await page.evaluate(() => {
        const safeButton = document.querySelector('button[data-item="safe"]') as HTMLElement | null
        const cleanButton = document.querySelector('button[data-item="clean"]') as HTMLElement | null
        const safeSvg = safeButton?.querySelector('svg') ?? null
        const cleanSvg = cleanButton?.querySelector('svg') ?? null
        const safePath = safeSvg?.querySelector('path') ?? null
        const cleanPath = cleanSvg?.querySelector('path') ?? null
        return {
          safe: {
            namespace: safeSvg?.namespaceURI ?? null,
            viewBox: safeSvg?.getAttribute('viewBox') ?? null,
            pathD: safePath?.getAttribute('d') ?? null,
            pathFill: safePath?.getAttribute('fill') ?? null,
            pathStrokeWidth: safePath?.getAttribute('stroke-width') ?? null,
          },
          clean: {
            namespace: cleanSvg?.namespaceURI ?? null,
            rootId: cleanSvg?.getAttribute('id') ?? null,
            rootStyle: cleanSvg?.getAttribute('style') ?? null,
            rootOnload: cleanSvg?.getAttribute('onload') ?? null,
            viewBox: cleanSvg?.getAttribute('viewBox') ?? null,
            forbiddenCount: cleanSvg?.querySelectorAll('style, use, image, a, foreignObject, script, animate, animateTransform, animateMotion').length ?? 0,
            pathCount: cleanSvg?.querySelectorAll('path').length ?? 0,
            pathD: cleanPath?.getAttribute('d') ?? null,
            pathId: cleanPath?.getAttribute('id') ?? null,
            pathStyle: cleanPath?.getAttribute('style') ?? null,
            pathOnclick: cleanPath?.getAttribute('onclick') ?? null,
            pathFill: cleanPath?.getAttribute('fill') ?? null,
            pathStroke: cleanPath?.getAttribute('stroke') ?? null,
            pathAriaLabel: cleanPath?.getAttribute('aria-label') ?? null,
          },
        }
      })
      expect(errors).toEqual([])
      expect(result.safe).toEqual({
        namespace: 'http://www.w3.org/2000/svg',
        viewBox: '0 0 24 24',
        pathD: 'M1 2 L3 4',
        pathFill: 'currentColor',
        pathStrokeWidth: '2',
      })
      expect(result.clean).toEqual({
        namespace: 'http://www.w3.org/2000/svg',
        rootId: null,
        rootStyle: 'display:block',
        rootOnload: null,
        viewBox: '0 0 24 24',
        forbiddenCount: 0,
        pathCount: 1,
        pathD: 'M1 2',
        pathId: null,
        pathStyle: null,
        pathOnclick: null,
        pathFill: null,
        pathStroke: null,
        pathAriaLabel: 'ok',
      })
    } finally {
      await page.close()
    }
  })
})
