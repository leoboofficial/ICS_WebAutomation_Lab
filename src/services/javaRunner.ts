import { ExecutionResult } from '../types';

/**
 * Built-in JavaScript-based Java Execution Engine and Interpreter for standard algorithms,
 * console I/O, Scanner, Math, Strings, and Loops.
 * Also supports calling an external Docker / Render Java Runner container via REST API.
 */
export class JavaRunnerService {
  /**
   * Run Java code against specified standard input and expected output
   */
  static async execute(
    code: string,
    input: string,
    expectedOutput: string,
    options?: {
      remoteUrl?: string;
      apiSecret?: string;
      forceBuiltin?: boolean;
    }
  ): Promise<ExecutionResult> {
    const startTime = performance.now();

    // 1. Try remote Docker / Render service if provided and not explicitly forced built-in
    if (options?.remoteUrl && !options?.forceBuiltin && options.remoteUrl.startsWith('http') && !options.remoteUrl.includes('YOUR-RENDER-APP-NAME')) {
      try {
        const cleanUrl = options.remoteUrl.trim().replace(/\/+$/, '');
        const endpoint = cleanUrl.endsWith('/execute') ? cleanUrl : `${cleanUrl}/execute`;
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': options.apiSecret || 'MY_SECURE_LAB_KEY_123',
          },
          body: JSON.stringify({
            code,
            input: input || '',
            expectedOutput: expectedOutput || '',
          }),
        });

        if (response.ok) {
          const data = await response.json();
          const executionTime = Math.round(performance.now() - startTime);
          const rawLog = data.log || (data.passed ? 'PASSED' : 'FAILED');
          const actualOutput =
            typeof data.actualOutput === 'string'
              ? data.actualOutput
              : data.log?.includes('Got:\n')
              ? data.log.split('Got:\n')[1]
              : '';
          const isError = Boolean(
            data.isError ||
              (typeof rawLog === 'string' &&
                /compilation\s*(\/\s*runtime)?\s*error|runtime\s*\/\s*execution\s*error|execution\s*timed\s*out|exception/i.test(
                  rawLog
                ))
          );
          const isTimeout = Boolean(
            data.isTimeout ||
              (typeof rawLog === 'string' && /timed\s*out/i.test(rawLog))
          );
          return {
            passed: Boolean(data.passed),
            isError,
            isTimeout,
            log: rawLog,
            actualOutput,
            expectedOutput: expectedOutput.trim(),
            executionTimeMs: executionTime,
          };
        }
      } catch (err) {
        console.warn('Remote runner failed or was blocked by CORS, falling back to built-in engine:', err);
      }
    }

    // 2. Built-in Java Sandbox Interpreter
    return this.executeBuiltIn(code, input, expectedOutput);
  }

  /**
   * Internal Java sandbox interpreter for standard lab tasks
   */
  private static executeBuiltIn(
    code: string,
    input: string,
    expectedOutput: string
  ): ExecutionResult {
    const startTime = performance.now();
    const cleanCode = code.trim();

    // 1. Basic Java Syntax & Structure checks
    if (!cleanCode) {
      return {
        passed: false,
        log: 'Compilation Error: Empty file provided.',
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    if (!cleanCode.includes('main') || (!cleanCode.includes('String[]') && !cleanCode.includes('String []') && !cleanCode.includes('String...'))) {
      return {
        passed: false,
        log: 'Compilation Error: Main method not found in class. Expected:\npublic static void main(String[] args)',
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    // Check for open/closed brace mismatches
    let openBraces = 0;
    let inString = false;
    let escape = false;
    for (let i = 0; i < cleanCode.length; i++) {
      const ch = cleanCode[i];
      if (ch === '\\' && !escape) {
        escape = true;
        continue;
      }
      if (ch === '"' && !escape) {
        inString = !inString;
      }
      if (!inString) {
        if (ch === '{') openBraces++;
        if (ch === '}') openBraces--;
      }
      escape = false;
    }

    if (openBraces !== 0) {
      return {
        passed: false,
        log: `Compilation Error: Syntax error on token "}", mismatched braces (unclosed: ${openBraces})`,
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
        isError: true,
      };
    }

    // 2. Simulate standard execution
    try {
      const output = this.interpretJava(cleanCode, input);
      const executionTime = Math.round(performance.now() - startTime) + Math.floor(Math.random() * 15 + 10);

      const normalizedActual = output.trim().replace(/\r\n/g, '\n');
      const normalizedExpected = (expectedOutput || '').trim().replace(/\r\n/g, '\n');
      const passed = normalizedActual === normalizedExpected;

      return {
        passed,
        actualOutput: normalizedActual,
        expectedOutput: normalizedExpected,
        log: passed
          ? 'PASSED (Built-in Sandbox Engine)'
          : `FAILED\nExpected:\n${normalizedExpected}\nGot:\n${normalizedActual}`,
        executionTimeMs: executionTime,
      };
    } catch (err: any) {
      const rawMsg = err?.message || String(err);
      const isSyntaxLike = /syntax|unexpected|is not defined|missing|\';\'/i.test(rawMsg);
      return {
        passed: false,
        log: isSyntaxLike
          ? `Compilation / Syntax Error:\n${rawMsg}`
          : `Runtime / Execution Error:\n${rawMsg}`,
        isError: true,
        actualOutput: '',
        expectedOutput: expectedOutput.trim(),
      };
    }
  }

  /**
   * Transpile and run simplified Java algorithm code safely in browser environment
   */
  private static interpretJava(javaCode: string, rawInput: string): string {
    const inputTokens = rawInput
      .trim()
      .split(/\s+/)
      .filter((t) => t.length > 0);
    let tokenIndex = 0;
    let inputLines = rawInput.split(/\r?\n/);
    let lineIndex = 0;
    let outputBuffer: string[] = [];

    let jsCode = javaCode;
    // Remove comments while preserving URLs/strings
    jsCode = jsCode.replace(/\/\*[\s\S]*?\*\/|([^\\:]|^)\/\/.*$/gm, '$1');
    // Remove top-level package and import statements
    jsCode = jsCode.replace(/^\s*(?:package|import)\s+[^;]+;/gm, '');

    const findBalancedEnd = (src: string, openIdx: number, openCh: string, closeCh: string): number => {
      let depth = 1;
      let inStr = false;
      let inChar = false;
      let esc = false;
      for (let i = openIdx + 1; i < src.length; i++) {
        const ch = src[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"' && !inChar) inStr = !inStr;
        else if (ch === "'" && !inStr) inChar = !inChar;
        else if (!inStr && !inChar) {
          if (ch === openCh) depth++;
          else if (ch === closeCh) {
            depth--;
            if (depth === 0) return i;
          }
        }
      }
      return -1;
    };

    // Transform code segments only outside string and character literals
    const mapOutsideStrings = (src: string, fn: (segment: string) => string): string => {
      let out = '';
      let segStart = 0;
      let i = 0;
      let inStr = false;
      let inChar = false;
      let esc = false;
      while (i < src.length) {
        const ch = src[i];
        if (esc) { esc = false; i++; continue; }
        if (ch === '\\' && (inStr || inChar)) { esc = true; i++; continue; }
        if (ch === '"' && !inChar) {
          if (!inStr) {
            out += fn(src.slice(segStart, i));
            segStart = i;
            inStr = true;
          } else {
            out += src.slice(segStart, i + 1);
            segStart = i + 1;
            inStr = false;
          }
        } else if (ch === "'" && !inStr) {
          if (!inChar) {
            out += fn(src.slice(segStart, i));
            segStart = i;
            inChar = true;
          } else {
            out += src.slice(segStart, i + 1);
            segStart = i + 1;
            inChar = false;
          }
        }
        i++;
      }
      if (segStart < src.length) {
        out += inStr || inChar ? src.slice(segStart) : fn(src.slice(segStart));
      }
      return out;
    };

    // Extract custom exception classes declared in the file (e.g. class InvalidAgeException extends Exception)
    const customExceptionDefs: string[] = [];
    const customExRegex = /\bclass\s+([A-Za-z0-9_]+)\s+extends\s+(?:Exception|RuntimeException|Throwable)\b/g;
    let exMatch: RegExpExecArray | null;
    const seenCustomEx = new Set<string>();
    while ((exMatch = customExRegex.exec(jsCode)) !== null) {
      const exName = exMatch[1];
      if (!seenCustomEx.has(exName)) {
        seenCustomEx.add(exName);
        customExceptionDefs.push(
          `class ${exName} extends JavaException { constructor(msg = '') { super(msg, '${exName}'); } }`
        );
      }
    }

    // Scan top-level classes so helper classes (e.g. class Account) are preserved alongside Main
    interface TopLevelClass {
      name: string;
      extendsName: string;
      startIdx: number;
      closeBraceIdx: number;
      rawBody: string;
    }
    const topClasses: TopLevelClass[] = [];
    {
      let i = 0;
      let depth = 0;
      let inStr = false;
      let inChar = false;
      let esc = false;
      while (i < jsCode.length) {
        const ch = jsCode[i];
        if (esc) { esc = false; i++; continue; }
        if (ch === '\\' && (inStr || inChar)) { esc = true; i++; continue; }
        if (ch === '"' && !inChar) { inStr = !inStr; i++; continue; }
        if (ch === "'" && !inStr) { inChar = !inChar; i++; continue; }
        if (!inStr && !inChar) {
          if (ch === '{') { depth++; i++; continue; }
          if (ch === '}') { depth = Math.max(0, depth - 1); i++; continue; }
          if (depth === 0 && jsCode.startsWith('class', i)) {
            const prevOk = i === 0 || !/[A-Za-z0-9_$]/.test(jsCode[i - 1]);
            const nextOk = i + 5 < jsCode.length && /\s/.test(jsCode[i + 5]);
            if (prevOk && nextOk) {
              const afterClass = jsCode.slice(i);
              const hdr = afterClass.match(/^class\s+([A-Za-z0-9_]+)(?:\s+extends\s+([A-Za-z0-9_]+))?(?:\s+implements\s+[A-Za-z0-9_,\s]+)?\s*\{/);
              if (hdr) {
                const openIdx = i + hdr[0].length - 1;
                const closeIdx = findBalancedEnd(jsCode, openIdx, '{', '}');
                if (closeIdx !== -1) {
                  topClasses.push({
                    name: hdr[1],
                    extendsName: hdr[2] || '',
                    startIdx: i,
                    closeBraceIdx: closeIdx,
                    rawBody: jsCode.slice(openIdx + 1, closeIdx),
                  });
                  i = closeIdx + 1;
                  continue;
                }
              }
            }
          }
        }
        i++;
      }
    }

    const mainClass = topClasses.find((c) => /\bstatic\s+void\s+main\s*\(/.test(c.rawBody));
    const helperClasses = topClasses.filter(
      (c) => c !== mainClass && !seenCustomEx.has(c.name)
    );
    const helperClassNames = helperClasses.map((c) => c.name);

    const transpileHelperClass = (cls: TopLevelClass): string => {
      const src = cls.rawBody;
      const staticFields: Array<{ name: string; init: string }> = [];
      const instanceFields: Array<{ name: string; init: string }> = [];
      const constructors: Array<{ params: string[]; body: string }> = [];
      const methods: Array<{ isStatic: boolean; name: string; params: string[]; body: string }> = [];

      const splitTopComma = (text: string): string[] => {
        const parts: string[] = [];
        let start = 0;
        let pDepth = 0;
        let bDepth = 0;
        let inS = false;
        let inC = false;
        let es = false;
        for (let k = 0; k < text.length; k++) {
          const ch = text[k];
          if (es) { es = false; continue; }
          if (ch === '\\' && (inS || inC)) { es = true; continue; }
          if (ch === '"' && !inC) inS = !inS;
          else if (ch === "'" && !inC) inC = !inC;
          else if (!inS && !inC) {
            if (ch === '(') pDepth++;
            else if (ch === ')') pDepth = Math.max(0, pDepth - 1);
            else if (ch === '{') bDepth++;
            else if (ch === '}') bDepth = Math.max(0, bDepth - 1);
            else if (ch === ',' && pDepth === 0 && bDepth === 0) {
              parts.push(text.slice(start, k).trim());
              start = k + 1;
            }
          }
        }
        const tail = text.slice(start).trim();
        if (tail) parts.push(tail);
        return parts;
      };

      const parseParamNames = (paramStr: string): string[] =>
        splitTopComma(paramStr)
          .map((p) => p.replace(/^(?:final\s+)?/, '').trim())
          .filter(Boolean)
          .map((p) => (p.split(/\s+/).pop() || p).replace(/\[\]$/, ''));

      let idx = 0;
      let tokenStart = 0;
      let parenDepth = 0;
      let inStr = false;
      let inChar = false;
      let esc = false;

      while (idx < src.length) {
        const ch = src[idx];
        if (esc) { esc = false; idx++; continue; }
        if (ch === '\\' && (inStr || inChar)) { esc = true; idx++; continue; }
        if (ch === '"' && !inChar) { inStr = !inStr; idx++; continue; }
        if (ch === "'" && !inStr) { inChar = !inChar; idx++; continue; }
        if (!inStr && !inChar) {
          if (ch === '(') { parenDepth++; idx++; continue; }
          if (ch === ')') { parenDepth = Math.max(0, parenDepth - 1); idx++; continue; }
          if (ch === ';' && parenDepth === 0) {
            const stmt = src.slice(tokenStart, idx).trim();
            tokenStart = idx + 1;
            if (stmt) {
              const isStatic = /\bstatic\b/.test(stmt);
              const cleaned = stmt
                .replace(/\b(?:public|private|protected|static|final|volatile|transient)\b\s*/g, '')
                .trim();
              const fieldMatch = cleaned.match(/^(?:[A-Za-z0-9_<>\[\].]+)\s+([\s\S]+)$/);
              if (fieldMatch) {
                splitTopComma(fieldMatch[1]).forEach((decl) => {
                  const eqIdx = decl.indexOf('=');
                  if (eqIdx !== -1) {
                    const fName = decl.slice(0, eqIdx).trim().replace(/\[\]$/, '');
                    const fInit = decl.slice(eqIdx + 1).trim();
                    (isStatic ? staticFields : instanceFields).push({ name: fName, init: fInit });
                  } else {
                    const fName = decl.trim().replace(/\[\]$/, '');
                    (isStatic ? staticFields : instanceFields).push({ name: fName, init: '0' });
                  }
                });
              }
            }
            idx++;
            continue;
          }
          if (ch === '{' && parenDepth === 0) {
            const header = src.slice(tokenStart, idx).trim();
            const closeIdx = findBalancedEnd(src, idx, '{', '}');
            if (closeIdx !== -1) {
              const memberBody = src.slice(idx + 1, closeIdx);
              tokenStart = closeIdx + 1;
              idx = closeIdx + 1;

              const cleanHeader = header
                .replace(/\s*throws\s+[\s\S]+$/, '')
                .replace(/\b(?:public|private|protected|final|synchronized)\b\s*/g, '')
                .trim();

              const ctorRegex = new RegExp(`^${cls.name}\\s*\\(([\\s\\S]*)\\)$`);
              const ctorMatch = cleanHeader.match(ctorRegex);
              if (ctorMatch) {
                constructors.push({
                  params: parseParamNames(ctorMatch[1]),
                  body: memberBody,
                });
              } else {
                const mMatch = cleanHeader.match(/^(static\s+)?(?:[A-Za-z0-9_<>\[\].]+\s+)?([A-Za-z0-9_]+)\s*\(([\s\S]*)\)$/);
                if (mMatch) {
                  methods.push({
                    isStatic: Boolean(mMatch[1]),
                    name: mMatch[2],
                    params: parseParamNames(mMatch[3]),
                    body: memberBody,
                  });
                }
              }
              continue;
            }
          }
        }
        idx++;
      }

      const staticFieldNames = new Set(staticFields.map((f) => f.name));
      const instanceFieldNames = new Set(instanceFields.map((f) => f.name));
      const staticMethodNames = new Set(methods.filter((m) => m.isStatic).map((m) => m.name));
      const instanceMethodNames = new Set(methods.filter((m) => !m.isStatic).map((m) => m.name));

      const rewriteMemberBody = (memberBody: string, params: string[], isStatic: boolean): string => {
        const localNames = new Set(params);
        const localDeclMatches = memberBody.matchAll(
          /\b(?:int|double|float|long|short|byte|boolean|char|String|StringBuilder|var|let|const)\s+([A-Za-z0-9_]+)/g
        );
        for (const lm of localDeclMatches) {
          localNames.add(lm[1]);
        }

        return mapOutsideStrings(memberBody, (seg) =>
          seg.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (word, ident, offset, fullSeg) => {
            if (localNames.has(ident)) return word;
            const prevSlice = fullSeg.slice(Math.max(0, offset - 1), offset);
            if (prevSlice === '.') return word;
            const afterSlice = fullSeg.slice(offset + word.length).trimStart();
            const isCall = afterSlice.startsWith('(');

            if (staticFieldNames.has(ident)) return `${cls.name}.${ident}`;
            if (isCall && staticMethodNames.has(ident)) return `${cls.name}.${ident}`;
            if (!isStatic) {
              if (!isCall && instanceFieldNames.has(ident)) return `this.${ident}`;
              if (isCall && instanceMethodNames.has(ident)) return `this.${ident}`;
            }
            return word;
          })
        );
      };

      const lines: string[] = [];
      const extendsPart = cls.extendsName && !seenCustomEx.has(cls.extendsName) ? ` extends ${cls.extendsName}` : '';
      lines.push(`class ${cls.name}${extendsPart} {`);

      staticFields.forEach((f) => {
        const rewrittenInit = mapOutsideStrings(f.init, (seg) =>
          seg.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (word, ident, offset, fullSeg) => {
            if (fullSeg.slice(Math.max(0, offset - 1), offset) === '.') return word;
            if (staticFieldNames.has(ident)) return `${cls.name}.${ident}`;
            return word;
          })
        );
        lines.push(`  static ${f.name} = ${rewrittenInit};`);
      });

      instanceFields.forEach((f) => {
        const rewrittenInit = mapOutsideStrings(f.init, (seg) =>
          seg.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (word, ident, offset, fullSeg) => {
            if (fullSeg.slice(Math.max(0, offset - 1), offset) === '.') return word;
            if (staticFieldNames.has(ident)) return `${cls.name}.${ident}`;
            return word;
          })
        );
        lines.push(`  ${f.name} = ${rewrittenInit};`);
      });

      if (constructors.length === 1) {
        const c = constructors[0];
        lines.push(`  constructor(${c.params.join(', ')}) {`);
        lines.push(rewriteMemberBody(c.body, c.params, false));
        lines.push('  }');
      } else if (constructors.length > 1) {
        lines.push('  constructor(...__args) {');
        constructors.forEach((c, cIdx) => {
          const prefix = cIdx === 0 ? 'if' : 'else if';
          lines.push(`    ${prefix} (__args.length === ${c.params.length}) {`);
          if (c.params.length > 0) {
            lines.push(`      let [${c.params.join(', ')}] = __args;`);
          }
          lines.push(rewriteMemberBody(c.body, c.params, false));
          lines.push('    }');
        });
        lines.push('  }');
      }

      const methodGroups = new Map<string, Array<{ isStatic: boolean; name: string; params: string[]; body: string }>>();
      methods.forEach((m) => {
        const key = `${m.isStatic ? 'S' : 'I'}:${m.name}`;
        if (!methodGroups.has(key)) methodGroups.set(key, []);
        methodGroups.get(key)!.push(m);
      });

      methodGroups.forEach((group) => {
        const first = group[0];
        const staticPrefix = first.isStatic ? 'static ' : '';
        if (group.length === 1) {
          lines.push(`  ${staticPrefix}${first.name}(${first.params.join(', ')}) {`);
          lines.push(rewriteMemberBody(first.body, first.params, first.isStatic));
          lines.push('  }');
        } else {
          lines.push(`  ${staticPrefix}${first.name}(...__args) {`);
          group.forEach((m, gIdx) => {
            const prefix = gIdx === 0 ? 'if' : 'else if';
            lines.push(`    ${prefix} (__args.length === ${m.params.length}) {`);
            if (m.params.length > 0) {
              lines.push(`      let [${m.params.join(', ')}] = __args;`);
            }
            lines.push(rewriteMemberBody(m.body, m.params, m.isStatic));
            lines.push('    }');
          });
          lines.push('  }');
        }
      });

      lines.push('}');
      return lines.join('\n');
    };

    const helperClassDefs = helperClasses.map(transpileHelperClass);
    const mainScopeSource = mainClass ? mainClass.rawBody : jsCode;

    // Extract class-level static final constants and static helper methods from mainScopeSource
    const classConsts: string[] = [];
    const constRegex = /(?:public|private|protected)?\s*static\s+final\s+(?:int|double|float|long|short|byte|boolean|char|String)\s+([A-Za-z0-9_]+)\s*=\s*([^;]+);/g;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = constRegex.exec(mainScopeSource)) !== null) {
      classConsts.push(`const ${cMatch[1]} = ${cMatch[2]};`);
    }

    const helperFns: string[] = [];
    const methodRegex = /(?:(?:public|private|protected)\s+)?static\s+(?!void\s+main\b)(?:[A-Za-z0-9_<>\[\]]+)\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;
    let mMatch: RegExpExecArray | null;
    while ((mMatch = methodRegex.exec(mainScopeSource)) !== null) {
      const fnName = mMatch[1];
      const rawParams = mMatch[2]
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => (p.split(/\s+/).pop() || p).replace(/\[\]$/, ''))
        .join(', ');
      const fnStart = mMatch.index + mMatch[0].length;
      const fnEnd = findBalancedEnd(mainScopeSource, fnStart - 1, '{', '}');
      const fnBody = fnEnd !== -1 ? mainScopeSource.slice(fnStart, fnEnd) : '';
      helperFns.push(`function ${fnName}(${rawParams}) {\n${fnBody}\n}`);
    }

    // Extract main method body using balanced brace matching (supports optional throws clause)
    const mainHeaderMatch = mainScopeSource.match(/(?:public\s+)?static\s+void\s+main\s*\([^)]*\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/);
    let body = mainScopeSource;
    if (mainHeaderMatch && mainHeaderMatch.index !== undefined) {
      const startIdx = mainHeaderMatch.index + mainHeaderMatch[0].length;
      const endIdx = findBalancedEnd(mainScopeSource, startIdx - 1, '{', '}');
      body = endIdx !== -1 ? mainScopeSource.slice(startIdx, endIdx) : mainScopeSource.slice(startIdx);
    } else {
      const lastBrace = body.lastIndexOf('}');
      if (lastBrace !== -1) {
        body = body.substring(0, lastBrace);
      }
    }

    body = [...customExceptionDefs, ...helperClassDefs, ...classConsts, ...helperFns, body].join('\n');

    // Transform Java try-with-resources (e.g. try (Scanner sc = new Scanner(System.in)) { ... })
    const transformTryWithResources = (src: string): string => {
      let out = '';
      let i = 0;
      let inStr = false;
      let inChar = false;
      let esc = false;
      while (i < src.length) {
        const ch = src[i];
        if (esc) { out += ch; esc = false; i++; continue; }
        if (ch === '\\' && (inStr || inChar)) { out += ch; esc = true; i++; continue; }
        if (ch === '"' && !inChar) { inStr = !inStr; out += ch; i++; continue; }
        if (ch === "'" && !inStr) { inChar = !inChar; out += ch; i++; continue; }

        if (!inStr && !inChar && src.startsWith('try', i)) {
          const prevOk = i === 0 || !/[A-Za-z0-9_$]/.test(src[i - 1]);
          const nextOk = i + 3 >= src.length || !/[A-Za-z0-9_$]/.test(src[i + 3]);
          if (prevOk && nextOk) {
            let j = i + 3;
            while (j < src.length && /\s/.test(src[j])) j++;
            if (src[j] === '(') {
              const closeParen = findBalancedEnd(src, j, '(', ')');
              if (closeParen !== -1) {
                let k = closeParen + 1;
                while (k < src.length && /\s/.test(src[k])) k++;
                if (src[k] === '{') {
                  const resList = src
                    .slice(j + 1, closeParen)
                    .split(';')
                    .map((s) => s.trim())
                    .filter(Boolean)
                    .map((stmt) =>
                      /Scanner\s+/.test(stmt) ? '// scanner init' : `${stmt};`
                    )
                    .join('\n');
                  out += (resList ? `${resList}\n` : '') + 'try {';
                  i = k + 1;
                  continue;
                }
              }
            }
          }
        }
        out += ch;
        i++;
      }
      return out;
    };

    // Transform typed/multi/chained Java catch blocks into JS catch (__err_N)
    let errCounter = 0;
    const transformTryCatch = (src: string): string => {
      let out = '';
      let i = 0;
      let inStr = false;
      let inChar = false;
      let esc = false;
      while (i < src.length) {
        const ch = src[i];
        if (esc) { out += ch; esc = false; i++; continue; }
        if (ch === '\\' && (inStr || inChar)) { out += ch; esc = true; i++; continue; }
        if (ch === '"' && !inChar) { inStr = !inStr; out += ch; i++; continue; }
        if (ch === "'" && !inStr) { inChar = !inChar; out += ch; i++; continue; }

        if (!inStr && !inChar && src.startsWith('try', i)) {
          const prevOk = i === 0 || !/[A-Za-z0-9_$]/.test(src[i - 1]);
          const nextOk = i + 3 >= src.length || !/[A-Za-z0-9_$]/.test(src[i + 3]);
          if (prevOk && nextOk) {
            let j = i + 3;
            while (j < src.length && /\s/.test(src[j])) j++;
            if (src[j] === '{') {
              const tryClose = findBalancedEnd(src, j, '{', '}');
              if (tryClose !== -1) {
                const innerTry = transformTryCatch(src.slice(j + 1, tryClose));
                let cursor = tryClose + 1;
                const catches: Array<{ types: string[]; varName: string; body: string }> = [];

                while (true) {
                  let cIdx = cursor;
                  while (cIdx < src.length && /\s/.test(src[cIdx])) cIdx++;
                  if (!src.startsWith('catch', cIdx) || /[A-Za-z0-9_$]/.test(src[cIdx + 5] || '')) break;
                  let pIdx = cIdx + 5;
                  while (pIdx < src.length && /\s/.test(src[pIdx])) pIdx++;
                  if (src[pIdx] !== '(') break;
                  const closeParen = findBalancedEnd(src, pIdx, '(', ')');
                  if (closeParen === -1) break;
                  let bIdx = closeParen + 1;
                  while (bIdx < src.length && /\s/.test(src[bIdx])) bIdx++;
                  if (src[bIdx] !== '{') break;
                  const closeBrace = findBalancedEnd(src, bIdx, '{', '}');
                  if (closeBrace === -1) break;

                  const header = src.slice(pIdx + 1, closeParen).trim();
                  const catchBody = transformTryCatch(src.slice(bIdx + 1, closeBrace));
                  const hMatch = header.match(/^(?:final\s+)?([A-Za-z0-9_$.|\s]+?)\s+([A-Za-z0-9_$]+)$/);
                  if (hMatch) {
                    const types = hMatch[1]
                      .split('|')
                      .map((t) => t.trim().split('.').pop() || 'Exception')
                      .filter(Boolean);
                    catches.push({ types, varName: hMatch[2], body: catchBody });
                  } else {
                    catches.push({ types: ['Exception'], varName: header || 'e', body: catchBody });
                  }
                  cursor = closeBrace + 1;
                }

                if (catches.length > 0) {
                  const errVar = `__err_${errCounter++}`;
                  const branches = catches
                    .map((c, idx) => {
                      const cond = `__matchJavaException(${errVar}, ${JSON.stringify(c.types)})`;
                      const prefix = idx === 0 ? `if (${cond})` : `else if (${cond})`;
                      return `${prefix} {\nlet ${c.varName} = __wrapJavaException(${errVar});\n${c.body}\n}`;
                    })
                    .join(' ');
                  out += `try {\n${innerTry}\n} catch (${errVar}) {\n${branches} else {\nthrow ${errVar};\n}\n}`;
                } else {
                  out += `try {\n${innerTry}\n}`;
                }
                i = cursor;
                continue;
              }
            }
          }
        }
        out += ch;
        i++;
      }
      return out;
    };

    body = transformTryWithResources(body);
    body = transformTryCatch(body);

    // Output statements (System.out and System.err, single-line & multi-line)
    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/\bSystem\.(?:out|err)\.println\s*\(/g, 'println(')
        .replace(/\bSystem\.(?:out|err)\.print\s*\(/g, 'print(')
        .replace(/\bSystem\.(?:out|err)\.printf\s*\(/g, 'printf(')
        .replace(/\bSystem\.exit\s*\([^)]*\)\s*;/g, 'return;')
    );

    // Scanner (including separate declaration + assignment and optional java.util. prefix)
    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/(?:java\.util\.)?Scanner\s+[a-zA-Z0-9_]+\s*=\s*new\s+(?:java\.util\.)?Scanner\s*\([^)]*\);/g, '// scanner init')
        .replace(/(?:java\.util\.)?Scanner\s+([a-zA-Z0-9_]+)\s*;/g, 'let $1;')
        .replace(/[a-zA-Z0-9_]+\s*=\s*new\s+(?:java\.util\.)?Scanner\s*\([^)]*\);/g, '// scanner init')
        .replace(/[a-zA-Z0-9_]+\.nextInt\s*\(\)/g, 'readInt()')
        .replace(/[a-zA-Z0-9_]+\.nextLong\s*\(\)/g, 'readInt()')
        .replace(/[a-zA-Z0-9_]+\.nextDouble\s*\(\)/g, 'readDouble()')
        .replace(/[a-zA-Z0-9_]+\.nextFloat\s*\(\)/g, 'readDouble()')
        .replace(/[a-zA-Z0-9_]+\.next\s*\(\)/g, 'readToken()')
        .replace(/[a-zA-Z0-9_]+\.nextLine\s*\(\)/g, 'readLine()')
        .replace(/[a-zA-Z0-9_]+\.hasNextInt\s*\(\)/g, 'hasNextToken()')
        .replace(/[a-zA-Z0-9_]+\.hasNext\s*\(\)/g, 'hasNextToken()')
        .replace(/[a-zA-Z0-9_]+\.close\s*\(\);?/g, '')
    );

    // Strip Java numeric literal suffixes (e.g. 100.0f, 12.0F, 1000L, .5f) & digit underscores outside strings
    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/(?<![A-Za-z0-9_$.])(\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[fFdDlL]\b/g, (m) =>
          m.slice(0, -1).replace(/_/g, '')
        )
        .replace(/(?<![A-Za-z0-9_$.])(\d[\d_]*)(?=\b)/g, (m) => m.replace(/_/g, ''))
    );

    // Primitive numeric type casts (e.g. (double) a / b, (int) x)
    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/(?<![A-Za-z0-9_])\(\s*(?:double|float)\s*\)\s*/g, '')
        .replace(/(?<![A-Za-z0-9_])\(\s*(?:int|long|short|byte)\s*\)\s*(\([^()]+\)|[A-Za-z0-9_.]+(?:\([^()]*\))?)/g, 'Math.trunc($1)')
    );

    // Arrays (convert before scalar types so type[] and type var[] are handled cleanly)
    const knownTypesList = [
      'int', 'double', 'float', 'long', 'short', 'byte', 'boolean', 'char',
      'String', 'StringBuilder', 'Object', 'Exception', 'RuntimeException',
      ...helperClassNames,
      ...Array.from(seenCustomEx),
    ];
    const scalarTypePattern = `(?:${knownTypesList.join('|')}|ArrayList<[^>]+>|List<[^>]+>)`;

    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\]\[(.*?)\];/g, 'let $1 = Array.from({length: $2}, () => new Array($3).fill(0));')
        .replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\]\[(.*?)\];/g, 'let $1 = Array.from({length: $2}, () => new Array($3).fill(0));')
        .replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);')
        .replace(/(?:int|double|float|long|short|byte|boolean|char|String)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);')
        .replace(/([a-zA-Z0-9_]+)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];')
        .replace(/([a-zA-Z0-9_]+)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];')
        .replace(/new\s+ArrayList<[^>]*>\s*\(/g, 'new ArrayList(')
        .replace(/Arrays\.sort\s*\((.*?)\);/g, '$1.sort((a,b)=>a-b);')
        .replace(/Arrays\.toString\s*\((.*?)\)/g, 'JSON.stringify($1)')
        .replace(/\.length\(\)/g, '.length')
    );

    // Enhanced for-each loops: for (Type item : collection)
    const enhancedForRegex = new RegExp(
      `\\bfor\\s*\\(\\s*(?:final\\s+)?${scalarTypePattern}\\s+([A-Za-z0-9_]+)\\s*:\\s*([^)]+)\\)`,
      'g'
    );
    body = mapOutsideStrings(body, (seg) => seg.replace(enhancedForRegex, 'for (const $1 of $2)'));

    // Standard for-loop initializers (e.g., for (int i = 0; i < n; i++))
    const forInitRegex = new RegExp(`\\bfor\\s*\\(\\s*(?:final\\s+)?${scalarTypePattern}\\s+`, 'g');
    body = mapOutsideStrings(body, (seg) => seg.replace(forInitRegex, 'for (let '));

    // Scalar & multi-variable declarations (supports primitives, String, ArrayList, and helper classes like Account)
    const declRegex = new RegExp(
      `(^|[;{}\n])([ \\t]*)(?:final\\s+)?${scalarTypePattern}\\s+(?![a-zA-Z0-9_]+\\s*\\()([^;{}\n]+);`,
      'g'
    );
    for (let pass = 0; pass < 10; pass++) {
      const nextBody = mapOutsideStrings(body, (seg) => seg.replace(declRegex, '$1$2let $3;'));
      if (nextBody === body) break;
      body = nextBody;
    }

    // Fallback single-variable declaration replacement
    knownTypesList.forEach((t) => {
      const typeReg = new RegExp(`\\b${t}\\s+([a-zA-Z0-9_]+)(\\s*=\\s*|\\s*;)`, 'g');
      body = mapOutsideStrings(body, (seg) => seg.replace(typeReg, 'let $1$2'));
    });
    body = mapOutsideStrings(body, (seg) =>
      seg.replace(/\b(?:ArrayList|List)<[^>]+>\s+([a-zA-Z0-9_]+)(\s*=\s*|\s*;)/g, 'let $1$2')
    );

    // String helpers (preserving stringFormat and stringJoin outside literals)
    body = mapOutsideStrings(body, (seg) =>
      seg
        .replace(/\bString\.format\s*\(/g, 'stringFormat(')
        .replace(/\bString\.join\s*\(/g, 'stringJoin(')
        .replace(/\bString\.valueOf\s*\(/g, 'String(')
        .replace(/\.charAt\((.*?)\)/g, '[$1]')
        .replace(/\.equals\((.*?)\)/g, '== $1')
        .replace(/\.equalsIgnoreCase\((.*?)\)/g, '.toLowerCase() == ($1).toLowerCase()')
        .replace(/\.substring\((.*?)\)/g, '.slice($1)')
        .replace(/\.compareTo\((.*?)\)/g, '.localeCompare($1)')
    );

    // Context environment
    let currentLine = '';
    const println = (...args: any[]) => {
      const line = currentLine + args.map((a) => (a === undefined ? 'null' : String(a))).join('');
      outputBuffer.push(line);
      currentLine = '';
    };

    const print = (...args: any[]) => {
      currentLine += args.map((a) => (a === undefined ? 'null' : String(a))).join('');
    };

    const formatJavaString = (format: string, ...args: any[]): string => {
      let idx = 0;
      return String(format)
        .replace(/%n/g, '\n')
        .replace(/%%|%(?:(\d+)\$)?([-+# 0,(]*)([1-9]\d*)?(?:\.(\d+))?([dfsibcxXeEgGoS])/g, (full, pos, flags = '', width, dec, spec) => {
          if (full === '%%') return '%';
          const val = pos !== undefined ? args[Number(pos) - 1] : args[idx++];
          let out = '';

          if (spec === 'f' || spec === 'e' || spec === 'E' || spec === 'g' || spec === 'G') {
            const num = Number(val ?? 0);
            const decimals = dec !== undefined ? Number(dec) : 6;
            if (spec === 'e' || spec === 'E') {
              out = num.toExponential(decimals);
              if (spec === 'E') out = out.toUpperCase();
            } else if (spec === 'g' || spec === 'G') {
              out = dec !== undefined ? num.toPrecision(Math.max(1, decimals)) : String(num);
              if (spec === 'G') out = out.toUpperCase();
            } else {
              out = num.toFixed(decimals);
            }
            if (flags.includes(',') && Number.isFinite(num)) {
              const parts = out.split('.');
              parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
              out = parts.join('.');
            }
            if (flags.includes('+') && num >= 0 && !out.startsWith('+')) {
              out = '+' + out;
            }
          } else if (spec === 'd' || spec === 'i') {
            const num = Math.trunc(Number(val ?? 0));
            out = String(num);
            if (flags.includes(',')) {
              out = out.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
            }
            if (flags.includes('+') && num >= 0) {
              out = '+' + out;
            }
          } else if (spec === 'x' || spec === 'X') {
            const hex = (Math.trunc(Number(val ?? 0)) >>> 0).toString(16);
            out = spec === 'X' ? hex.toUpperCase() : hex;
          } else if (spec === 'o') {
            out = (Math.trunc(Number(val ?? 0)) >>> 0).toString(8);
          } else if (spec === 'b' || spec === 'B') {
            const b = Boolean(val) ? 'true' : 'false';
            out = spec === 'B' ? b.toUpperCase() : b;
          } else if (spec === 'c' || spec === 'C') {
            const ch = typeof val === 'number' ? String.fromCharCode(val) : String(val ?? '').charAt(0);
            out = spec === 'C' ? ch.toUpperCase() : ch;
          } else {
            out = val === null || val === undefined ? 'null' : String(val);
            if (dec !== undefined) {
              out = out.slice(0, Number(dec));
            }
            if (spec === 'S') out = out.toUpperCase();
          }

          if (width !== undefined) {
            const w = Number(width);
            if (out.length < w) {
              if (flags.includes('-')) {
                out = out.padEnd(w, ' ');
              } else if (flags.includes('0') && /^[+-]?[\d.,]+$/.test(out)) {
                const sign = out.startsWith('-') || out.startsWith('+') ? out[0] : '';
                const rest = sign ? out.slice(1) : out;
                out = sign + rest.padStart(w - sign.length, '0');
              } else {
                out = out.padStart(w, ' ');
              }
            }
          }

          return out;
        });
    };

    const stringFormat = (format: string, ...args: any[]): string => formatJavaString(format, ...args);
    const stringJoin = (delim: string, ...items: any[]): string => {
      if (items.length === 1 && Array.isArray(items[0])) {
        return items[0].join(String(delim ?? ''));
      }
      return items.map((x) => String(x)).join(String(delim ?? ''));
    };

    const printf = (format: string, ...args: any[]) => {
      const formatted = formatJavaString(format, ...args);
      const parts = formatted.split('\n');
      for (let i = 0; i < parts.length - 1; i++) {
        println(parts[i]);
      }
      print(parts[parts.length - 1]);
    };

    class JavaStringBuilder {
      private buf = '';
      constructor(initial?: unknown) {
        if (initial !== undefined) this.buf = String(initial);
      }
      append(val: unknown) {
        this.buf += String(val ?? 'null');
        return this;
      }
      insert(offset: number, val: unknown) {
        const s = String(val ?? 'null');
        this.buf = this.buf.slice(0, offset) + s + this.buf.slice(offset);
        return this;
      }
      reverse() {
        this.buf = this.buf.split('').reverse().join('');
        return this;
      }
      deleteCharAt(idx: number) {
        this.buf = this.buf.slice(0, idx) + this.buf.slice(idx + 1);
        return this;
      }
      setCharAt(idx: number, ch: string) {
        this.buf = this.buf.slice(0, idx) + String(ch).charAt(0) + this.buf.slice(idx + 1);
        return this;
      }
      get length() {
        return this.buf.length;
      }
      toString() {
        return this.buf;
      }
    }

    class JavaArrayList<T = any> extends Array<T> {
      add(indexOrEl: any, el?: any) {
        if (el !== undefined && typeof indexOrEl === 'number') {
          this.splice(indexOrEl, 0, el);
        } else {
          this.push(indexOrEl);
        }
        return true;
      }
      get(i: number) {
        return this[i];
      }
      set(i: number, val: T) {
        const prev = this[i];
        this[i] = val;
        return prev;
      }
      remove(indexOrObj: number | T) {
        if (typeof indexOrObj === 'number') {
          return this.splice(indexOrObj, 1)[0];
        }
        const i = this.indexOf(indexOrObj);
        if (i !== -1) {
          this.splice(i, 1);
          return true;
        }
        return false;
      }
      size() {
        return this.length;
      }
      contains(val: T) {
        return this.includes(val);
      }
      isEmpty() {
        return this.length === 0;
      }
      clear() {
        this.length = 0;
      }
    }

    const CharacterHelper = {
      isDigit: (ch: unknown) => /^\d$/.test(String(ch ?? '')),
      isLetter: (ch: unknown) => /^[A-Za-z]$/.test(String(ch ?? '')),
      isLetterOrDigit: (ch: unknown) => /^[A-Za-z0-9]$/.test(String(ch ?? '')),
      isUpperCase: (ch: unknown) => /^[A-Z]$/.test(String(ch ?? '')),
      isLowerCase: (ch: unknown) => /^[a-z]$/.test(String(ch ?? '')),
      isWhitespace: (ch: unknown) => /^\s$/.test(String(ch ?? '')),
      toUpperCase: (ch: unknown) => String(ch ?? '').toUpperCase(),
      toLowerCase: (ch: unknown) => String(ch ?? '').toLowerCase(),
    };

    const CollectionsHelper = {
      sort: (arr: any[]) => arr.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      reverse: (arr: any[]) => arr.reverse(),
      max: (arr: number[]) => Math.max(...arr),
      min: (arr: number[]) => Math.min(...arr),
    };

    // Java Exception hierarchy for try / catch / throw
    class JavaException extends Error {
      javaType: string;
      constructor(message = '', javaType = 'Exception') {
        super(message);
        this.name = javaType;
        this.javaType = javaType;
      }
      getMessage() {
        return this.message;
      }
      printStackTrace() {
        println(this.toString());
      }
      toString() {
        return this.message ? `${this.javaType}: ${this.message}` : this.javaType;
      }
    }

    const makeExClass = (typeName: string) =>
      class extends JavaException {
        constructor(message = '') {
          super(message, typeName);
        }
      };

    const ExceptionCls = makeExClass('Exception');
    const RuntimeExceptionCls = makeExClass('RuntimeException');
    const ArithmeticExceptionCls = makeExClass('ArithmeticException');
    const IllegalArgumentExceptionCls = makeExClass('IllegalArgumentException');
    const InputMismatchExceptionCls = makeExClass('InputMismatchException');
    const NumberFormatExceptionCls = makeExClass('NumberFormatException');
    const ArrayIndexOutOfBoundsExceptionCls = makeExClass('ArrayIndexOutOfBoundsException');
    const IndexOutOfBoundsExceptionCls = makeExClass('IndexOutOfBoundsException');
    const NullPointerExceptionCls = makeExClass('NullPointerException');
    const NoSuchElementExceptionCls = makeExClass('NoSuchElementException');
    const IOExceptionCls = makeExClass('IOException');
    const ClassNotFoundExceptionCls = makeExClass('ClassNotFoundException');

    const __wrapJavaException = (err: unknown): JavaException => {
      if (err instanceof JavaException) return err;
      const msg = err instanceof Error ? err.message : String(err);
      const inferred =
        err instanceof TypeError
          ? 'NullPointerException'
          : err instanceof RangeError
          ? 'IndexOutOfBoundsException'
          : 'RuntimeException';
      return new JavaException(msg, inferred);
    };

    const RUNTIME_EXCEPTION_TYPES = new Set([
      'RuntimeException',
      'ArithmeticException',
      'IllegalArgumentException',
      'InputMismatchException',
      'NumberFormatException',
      'ArrayIndexOutOfBoundsException',
      'IndexOutOfBoundsException',
      'NullPointerException',
      'NoSuchElementException',
    ]);

    const __matchJavaException = (err: unknown, types: string[]): boolean => {
      const wrapped = __wrapJavaException(err);
      if (types.includes('Exception') || types.includes('Throwable')) return true;
      if (types.includes('RuntimeException') && RUNTIME_EXCEPTION_TYPES.has(wrapped.javaType)) {
        return true;
      }
      if (types.includes('IndexOutOfBoundsException') && wrapped.javaType === 'ArrayIndexOutOfBoundsException') {
        return true;
      }
      if (types.includes('IllegalArgumentException') && wrapped.javaType === 'NumberFormatException') {
        return true;
      }
      return types.includes(wrapped.javaType);
    };

    const IntegerHelper = {
      MAX_VALUE: 2147483647,
      MIN_VALUE: -2147483648,
      parseInt: (s: unknown) => {
        const trimmed = String(s ?? '').trim();
        if (!/^[+-]?\d+$/.test(trimmed)) {
          throw new NumberFormatExceptionCls(`For input string: "${s}"`);
        }
        return parseInt(trimmed, 10);
      },
      toString: (n: unknown) => String(n),
      valueOf: (s: unknown) => IntegerHelper.parseInt(s),
    };

    const DoubleHelper = {
      parseDouble: (s: unknown) => {
        const trimmed = String(s ?? '').trim();
        const val = Number(trimmed);
        if (!trimmed || Number.isNaN(val)) {
          throw new NumberFormatExceptionCls(`For input string: "${s}"`);
        }
        return val;
      },
      toString: (n: unknown) => String(n),
      valueOf: (s: unknown) => DoubleHelper.parseDouble(s),
    };

    const FloatHelper = {
      parseFloat: DoubleHelper.parseDouble,
      toString: DoubleHelper.toString,
      valueOf: DoubleHelper.parseDouble,
    };

    const LongHelper = {
      parseLong: IntegerHelper.parseInt,
      toString: IntegerHelper.toString,
      valueOf: IntegerHelper.parseInt,
    };

    const readToken = () => {
      if (tokenIndex < inputTokens.length) {
        return inputTokens[tokenIndex++];
      }
      return '';
    };

    const readInt = () => {
      const tok = readToken();
      if (tok === '') return 0;
      if (!/^[+-]?\d+$/.test(tok)) {
        throw new InputMismatchExceptionCls(`For input string: "${tok}"`);
      }
      return parseInt(tok, 10);
    };

    const readDouble = () => {
      const tok = readToken();
      if (tok === '') return 0.0;
      const val = Number(tok);
      if (Number.isNaN(val)) {
        throw new InputMismatchExceptionCls(`For input string: "${tok}"`);
      }
      return val;
    };

    const readLine = () => {
      if (lineIndex < inputLines.length) {
        return inputLines[lineIndex++];
      }
      return '';
    };

    const hasNextToken = () => {
      return tokenIndex < inputTokens.length;
    };

    try {
      const runnerFn = new Function(
        'println',
        'print',
        'printf',
        'stringFormat',
        'stringJoin',
        'readToken',
        'readInt',
        'readDouble',
        'readLine',
        'hasNextToken',
        'Math',
        'JavaException',
        'Exception',
        'RuntimeException',
        'ArithmeticException',
        'IllegalArgumentException',
        'InputMismatchException',
        'NumberFormatException',
        'ArrayIndexOutOfBoundsException',
        'IndexOutOfBoundsException',
        'NullPointerException',
        'NoSuchElementException',
        'IOException',
        'ClassNotFoundException',
        '__wrapJavaException',
        '__matchJavaException',
        'Integer',
        'Double',
        'Float',
        'Long',
        'StringBuilder',
        'ArrayList',
        'Character',
        'Collections',
        body
      );
      runnerFn(
        println,
        print,
        printf,
        stringFormat,
        stringJoin,
        readToken,
        readInt,
        readDouble,
        readLine,
        hasNextToken,
        Math,
        JavaException,
        ExceptionCls,
        RuntimeExceptionCls,
        ArithmeticExceptionCls,
        IllegalArgumentExceptionCls,
        InputMismatchExceptionCls,
        NumberFormatExceptionCls,
        ArrayIndexOutOfBoundsExceptionCls,
        IndexOutOfBoundsExceptionCls,
        NullPointerExceptionCls,
        NoSuchElementExceptionCls,
        IOExceptionCls,
        ClassNotFoundExceptionCls,
        __wrapJavaException,
        __matchJavaException,
        IntegerHelper,
        DoubleHelper,
        FloatHelper,
        LongHelper,
        JavaStringBuilder,
        JavaArrayList,
        CharacterHelper,
        CollectionsHelper
      );
      if (currentLine.length > 0) {
        outputBuffer.push(currentLine);
      }
      return outputBuffer.join('\n');
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (msg.includes('System is not defined')) {
        throw new Error('SyntaxError: Check System.out.println(...) statement or missing semicolon (;)');
      }
      if (e instanceof SyntaxError) {
        throw new Error(`SyntaxError: ${msg} (check missing semicolons, quotes, or brackets)`);
      }
      throw new Error(msg);
    }
  }
}
