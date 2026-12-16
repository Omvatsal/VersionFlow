import { Injectable } from '@nestjs/common';
import { Lang, parse, pattern } from '@ast-grep/napi';

export type GithubCodeFinding = { method: string; path: string; file: string; line: number; framework: string; documentationStatus: 'documented' | 'partially-documented' | 'undocumented'; documentation: string[]; evidence: string };
export type GithubCodeDependency = { sourceFile: string; sourceLine: number; method: string; targetPath: string; evidence: string; confidence: 'high' | 'medium' };
type TreeFile = { path: string; type: string; size?: number; sha?: string };

@Injectable()
export class GithubCodeScannerService {
  private async mapLimit<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
    const output: R[] = []; let cursor = 0;
    const run = async () => { while (cursor < items.length) { const index = cursor++; output[index] = await worker(items[index]!); } };
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
    return output;
  }

  private sourceLanguage(path: string) { if (/\.tsx?$/i.test(path)) return path.endsWith('.tsx') ? Lang.Tsx : Lang.TypeScript; if (/\.jsx?$/i.test(path)) return Lang.JavaScript; return null; }
  private literal(value: string) { const text = value.trim(); if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) return text.slice(1, -1); if (text.startsWith('`') && text.endsWith('`')) return text.slice(1, -1).replace(/\$\{[^}]+\}/g, ':param'); return text.startsWith('/') ? text : '{dynamic}'; }
  private documentation(lines: string[], line: number, documentationFiles: string[]) { const nearby = lines.slice(Math.max(0, line - 6), line).filter((item) => /\/\/|\/\*|\*\/|#|"""|'''/.test(item)).map((item) => item.trim()).filter(Boolean).slice(-3); return { status: nearby.length ? 'documented' as const : documentationFiles.length ? 'partially-documented' as const : 'undocumented' as const, sources: nearby.length ? nearby : documentationFiles.slice(0, 3) }; }

  private astFindings(content: string, file: string, lines: string[], docs: string[]): GithubCodeFinding[] {
    const language = this.sourceLanguage(file); if (!language) return [];
    const root = parse(language, content); const findings: GithubCodeFinding[] = []; const seen = new Set<string>();
    for (const method of ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']) {
      const matches = root.root().findAll(pattern(language, `$ROUTER.${method}($PATH, $$$ARGS)`));
      for (const node of matches) { const route = node.getMatch('PATH'); if (!route) continue; const range = node.range(); const line = range.start.line + 1; const path = this.literal(route.text()); const key = `${method}:${path}`; if (seen.has(key)) continue; seen.add(key); const doc = this.documentation(lines, line - 1, docs); findings.push({ method: method.toUpperCase(), path, file, line, framework: 'AST route call', documentationStatus: doc.status, documentation: doc.sources, evidence: lines[line - 1]?.trim().slice(0, 240) || node.text().slice(0, 240) }); }
    }
    return findings;
  }

  private fallbackFindings(content: string, file: string, lines: string[], docs: string[]): GithubCodeFinding[] {
    const findings: GithubCodeFinding[] = []; const patterns: Array<{ framework: string; regex: RegExp; methodIndex: number; pathIndex: number }> = [{ framework: 'Flask', regex: /@(?:app|api|bp)\.route\s*\(\s*['"]([^'"]+)['"]/gi, methodIndex: 0, pathIndex: 1 }, { framework: 'Spring', regex: /@(GetMapping|PostMapping|PutMapping|PatchMapping|DeleteMapping|RequestMapping)\s*\(\s*(?:value\s*=\s*)?['"]([^'"]+)['"]/gi, methodIndex: 1, pathIndex: 2 }, { framework: 'ASP.NET', regex: /\[(HttpGet|HttpPost|HttpPut|HttpPatch|HttpDelete|Route)\s*(?:\(\s*['"]([^'"]*)['"]\s*\))?\]/gi, methodIndex: 1, pathIndex: 2 }, { framework: 'Go HTTP', regex: /\b(?:GET|POST|PUT|PATCH|DELETE)\s*\(\s*['"]([^'"]+)['"]/gi, methodIndex: 0, pathIndex: 1 }];
    for (const item of patterns) { item.regex.lastIndex = 0; let match: RegExpExecArray | null; while ((match = item.regex.exec(content))) { const line = content.slice(0, match.index).split(/\r?\n/).length; const rawMethod = item.methodIndex === 0 ? (item.framework === 'Flask' ? 'ANY' : match[0].match(/GET|POST|PUT|PATCH|DELETE/i)?.[0] || 'ANY') : match[item.methodIndex] || 'ANY'; const path = match[item.pathIndex] || '{dynamic}'; const doc = this.documentation(lines, line - 1, docs); findings.push({ method: rawMethod.toUpperCase().replace('MAPPING', ''), path, file, line, framework: item.framework, documentationStatus: doc.status, documentation: doc.sources, evidence: lines[line - 1]?.trim().slice(0, 240) || '' }); } }
    return findings;
  }

  private outboundCalls(content: string, file: string, lines: string[]): GithubCodeDependency[] {
    const calls: GithubCodeDependency[] = [];
    const normalize = (raw: string) => { try { const parsed = new URL(raw); return parsed.pathname || '/'; } catch { return raw.split('?')[0] || ''; } };
    const add = (match: RegExpExecArray, rawMethod: string, rawTarget: string) => { const targetPath = normalize(rawTarget).replace(/\$\{[^}]+\}/g, ':param'); if (!targetPath.startsWith('/')) return; const line = content.slice(0, match.index).split(/\r?\n/).length; calls.push({ sourceFile: file, sourceLine: line, method: rawMethod.toUpperCase(), targetPath, evidence: lines[line - 1]?.trim().slice(0, 240) || match[0], confidence: rawTarget.includes('${') || /^https?:\/\//i.test(rawTarget) ? 'medium' : 'high' }); };
    const fetchRegex = /\bfetch\s*\(\s*["'`]([^"'`]+)["'`]/gi;
    let match: RegExpExecArray | null;
    while ((match = fetchRegex.exec(content))) { const window = content.slice(match.index, match.index + 600); const method = window.match(/\bmethod\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["'`]/i)?.[1] || 'GET'; add(match, method, match[1] || ''); }
    const methodRegex = /\b(?:axios|http|https|client|api|requests)\s*\.\s*(get|post|put|patch|delete|head|options|request)\s*\(\s*["'`]([^"'`]+)["'`]/gi;
    while ((match = methodRegex.exec(content))) add(match, String(match[1] || 'GET') === 'request' ? (content.slice(match.index, match.index + 400).match(/\bmethod\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["'`]/i)?.[1] || 'GET') : String(match[1] || 'GET'), match[2] || '');
    const objectRegex = /\b(?:axios|http|https|client|api)\s*\.\s*(?:request|send)\s*\(\s*\{[\s\S]{0,500}?\b(?:url|uri|path)\s*:\s*["'`]([^"'`]+)["'`][\s\S]{0,500}?\}/gi;
    while ((match = objectRegex.exec(content))) add(match, content.slice(match.index, match.index + 500).match(/\bmethod\s*:\s*["'`](GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)["'`]/i)?.[1] || 'GET', match[1] || '');
    return Array.from(new Map(calls.map((call) => [`${call.sourceFile}:${call.sourceLine}:${call.method}:${call.targetPath}`, call])).values());
  }

  async scan(input: { fullName: string; branch: string; token: string }) {
    const headers = { Authorization: `Bearer ${input.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
    const treeResponse = await fetch(`https://api.github.com/repos/${input.fullName}/git/trees/${encodeURIComponent(input.branch)}?recursive=1`, { headers });
    if (!treeResponse.ok) throw new Error(`GitHub returned ${treeResponse.status} while reading the repository tree`);
    const tree = await treeResponse.json() as { sha?: string; tree?: TreeFile[]; truncated?: boolean }; const files = tree.tree || [];
    const documentationFiles = files.filter((item) => item.type === 'blob' && /(readme|docs?\/|openapi|swagger|api[-_ ]?reference)/i.test(item.path) && /\.(md|mdx|json|ya?ml|xml)$/i.test(item.path)).map((item) => item.path).slice(0, 40);
    const sourceFiles = files.filter((item) => item.type === 'blob' && Boolean(item.sha) && (item.size || 0) <= 1_000_000 && /\.(ts|tsx|js|jsx|py|java|kt|cs|go|rb|php)$/i.test(item.path) && !/(^|\/)(node_modules|vendor|dist|build|coverage|\.next(?:-dev)?|target|out|public|generated|gen|tmp|temp|cache|docs?)(\/|$)/i.test(item.path) && !/(node_modules__|\.next[-_]?dev|webpack|turbopack|\.map$|\.min\.(?:js|css)$|\.bundle\.(?:js|css)$|\.d\.ts$|(?:^|[._-])(test|spec|stories|snapshot|generated)(?:[._-]|$)|(?:^|\/)(webpack|vite|rollup|tsup|babel|eslint|prettier|jest|vitest|playwright|next)\.config\.)/i.test(item.path)).slice(0, 600);
    const errors: string[] = []; const scanned = await this.mapLimit(sourceFiles, 8, async (file) => { try { const response = await fetch(`https://api.github.com/repos/${input.fullName}/git/blobs/${file.sha}`, { headers }); if (!response.ok) throw new Error(`GitHub returned ${response.status}`); const body = await response.json() as { content?: string; encoding?: string }; if (!body.content || body.encoding !== 'base64') throw new Error('unsupported blob response'); const content = Buffer.from(body.content.replace(/\s/g, ''), 'base64').toString('utf8'); const lines = content.split(/\r?\n/); const findings = this.astFindings(content, file.path, lines, documentationFiles); if (!findings.length) findings.push(...this.fallbackFindings(content, file.path, lines, documentationFiles)); return { findings, dependencies: this.outboundCalls(content, file.path, lines) }; } catch (error: unknown) { errors.push(`${file.path}: ${error instanceof Error ? error.message : 'scan failed'}`); return { findings: [], dependencies: [] as GithubCodeDependency[] }; } });
    const findings = Array.from(new Map(scanned.flatMap((item) => item.findings).map((finding) => [`${finding.file}:${finding.method}:${finding.path}`, finding])).values());
    const dependencies = scanned.flatMap((item) => item.dependencies);
    return { sourceRevision: tree.sha || input.branch, scannedFiles: sourceFiles.length, findings, dependencies, documentationFiles, errors: tree.truncated ? ['GitHub truncated the repository tree; narrow the repository or scan by directory for complete coverage.'] : errors };
  }
}
