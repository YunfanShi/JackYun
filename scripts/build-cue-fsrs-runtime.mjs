import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const portal = process.env.JACKYUN_PORTAL_DIR || path.join(root, 'website/jackyun-portal');
const require = createRequire(path.join(portal, 'package.json'));
const ts = require('typescript');
const source = fs.readFileSync(path.join(root, 'overlays/desktop-cue-fsrs.ts'), 'utf8');
function declaration(filename, name) {
  const text = fs.readFileSync(path.join(portal, 'src/lib/learning', filename), 'utf8');
  const parsed = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true);
  const node = parsed.statements.find(n =>
    (ts.isFunctionDeclaration(n) && n.name?.text === name) ||
    (ts.isVariableStatement(n) && n.declarationList.declarations.some(d => d.name.getText(parsed) === name)));
  if (!node) throw new Error('Missing shared scheduler dependency: ' + name);
  return node.getText(parsed).replace(/^export\s+/, '');
}
// Keep the exact UI scheduler and its small content-signature dependency. Fail if imports change.
const parsed = ts.createSourceFile('desktop-cue-fsrs.ts', source, ts.ScriptTarget.Latest, true);
const imports = parsed.statements.filter(ts.isImportDeclaration);
for (const item of imports) {
  if (!item.importClause?.isTypeOnly && item.moduleSpecifier.text !== './learning-assistance.ts') {
    throw new Error('Unexpected FSRS runtime dependency: ' + item.moduleSpecifier.text);
  }
}
const helpers = [
  declaration('cue-understanding.ts', 'DEEP_CUE_DIMENSIONS'),
  declaration('cue-understanding.ts', 'hasDeepUnderstanding'),
  declaration('learning-assistance.ts', 'cueContentSignature'),
].join('\n');
const body = parsed.statements.filter(n => !ts.isImportDeclaration(n)).map(n=>n.getFullText(parsed)).join('\n');
const js = ts.transpileModule(helpers + '\n' + body, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, removeComments: false },
  reportDiagnostics: true,
});
if (js.diagnostics?.some(d => d.category === ts.DiagnosticCategory.Error)) throw new Error('FSRS runtime transpilation failed');
const output = '// GENERATED: node scripts/build-cue-fsrs-runtime.mjs — from desktop-cue-fsrs.ts, retain exact scheduling logic.\n' + js.outputText;
const destination = path.join(root,'src/cue-fsrs-runtime.cjs');
if (process.argv.includes('--check')) {
  if (!fs.existsSync(destination) || fs.readFileSync(destination,'utf8') !== output) throw new Error('FSRS runtime is stale; regenerate it.');
} else fs.writeFileSync(destination,output);
