// A language server's hover and completion docs as the editor draws them (src/components/panels/files/editor/editorHtml.ts): formatting, code and web links kept; scripts, handlers, styles, images, frames and other links gone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './support/dom.ts';
import { sanitizeDocHtml } from '../src/components/panels/files/editor/editorHtml.ts';

test('formatting, code with its token classes and web links stay; everything that could run or load goes', () => {
  assert.equal(
    sanitizeDocHtml('<p><strong>x</strong> <code class="tok-keyword">let</code> <a href="https://example.com/d">docs</a></p>'),
    '<p><strong>x</strong> <code class="tok-keyword">let</code> <a href="https://example.com/d" target="_blank" rel="noreferrer noopener">docs</a></p>',
  );
  assert.equal(sanitizeDocHtml('<a href="javascript:alert(1)" onclick="x()">go</a>'), '<a>go</a>');
  assert.equal(sanitizeDocHtml('<span class="x&quot; onload=&quot;y" style="color:red">t</span>'), '<span>t</span>');
  assert.equal(sanitizeDocHtml('<img src=x onerror="alert(1)">a<script>b()</script><iframe src="//e"></iframe><svg><g/></svg>'), 'a');
  assert.equal(sanitizeDocHtml('<custom-tag>kept text</custom-tag><!-- note -->'), 'kept text');
  assert.equal(sanitizeDocHtml('<a>no link</a>'), '<a>no link</a>');
});
