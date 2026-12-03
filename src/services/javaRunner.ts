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
    // Remove comments
    jsCode = jsCode.replace(/\/\*[\s\S]*?\*\/|([^\\:]|^)\/\/.*$/gm, '$1');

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

    // Extract class-level static final constants and static helper methods outside main
    const classConsts: string[] = [];
    const constRegex = /(?:public|private|protected)?\s*static\s+final\s+(?:int|double|float|long|short|byte|boolean|char|String)\s+([A-Za-z0-9_]+)\s*=\s*([^;]+);/g;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = constRegex.exec(jsCode)) !== null) {
      classConsts.push(`const ${cMatch[1]} = ${cMatch[2]};`);
    }

    const helperFns: string[] = [];
    const methodRegex = /(?:(?:public|private|protected)\s+)?static\s+(?!void\s+main\b)(?:[A-Za-z0-9_<>\[\]]+)\s+([A-Za-z0-9_]+)\s*\(([^)]*)\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/g;
    let mMatch: RegExpExecArray | null;
    while ((mMatch = methodRegex.exec(jsCode)) !== null) {
      const fnName = mMatch[1];
      const rawParams = mMatch[2]
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => p.split(/\s+/).pop() || p)
        .join(', ');
      const fnStart = mMatch.index + mMatch[0].length;
      let d = 1;
      let iStr = false;
      let iChar = false;
      let esc = false;
      let fnEnd = jsCode.length;
      for (let i = fnStart; i < jsCode.length; i++) {
        const ch = jsCode[i];
        if (esc) { esc = false; continue; }
        if (ch === '\\') { esc = true; continue; }
        if (ch === '"' && !iChar) iStr = !iStr;
        else if (ch === "'" && !iStr) iChar = !iChar;
        else if (!iStr && !iChar) {
          if (ch === '{') d++;
          else if (ch === '}') {
            d--;
            if (d === 0) { fnEnd = i; break; }
          }
        }
      }
      const fnBody = jsCode.slice(fnStart, fnEnd);
      helperFns.push(`function ${fnName}(${rawParams}) {\n${fnBody}\n}`);
    }

    // Extract main method body using balanced brace matching (supports optional throws clause)
    const mainHeaderMatch = jsCode.match(/(?:public\s+)?static\s+void\s+main\s*\([^)]*\)\s*(?:throws\s+[A-Za-z0-9_.,\s]+)?\{/);
    let body = jsCode;
    if (mainHeaderMatch && mainHeaderMatch.index !== undefined) {
      const startIdx = mainHeaderMatch.index + mainHeaderMatch[0].length;
      let depth = 1;
      let inStr = false;
      let inChar = false;
      let esc = false;
      let endIdx = jsCode.length;
      for (let i = startIdx; i < jsCode.length; i++) {
        const ch = jsCode[i];
        if (esc) {
          esc = false;
          continue;
        }
        if (ch === '\\') {
          esc = true;
          continue;
        }
        if (ch === '"' && !inChar) {
          inStr = !inStr;
        } else if (ch === "'" && !inStr) {
          inChar = !inChar;
        } else if (!inStr && !inChar) {
          if (ch === '{') depth++;
          else if (ch === '}') {
            depth--;
            if (depth === 0) {
              endIdx = i;
              break;
            }
          }
        }
      }
      body = jsCode.slice(startIdx, endIdx);
    } else {
      const lastBrace = body.lastIndexOf('}');
      if (lastBrace !== -1) {
        body = body.substring(0, lastBrace);
      }
    }

    body = [...customExceptionDefs, ...classConsts, ...helperFns, body].join('\n');

    // Balanced delimiter helper for try-with-resources & try/catch rewriting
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
    body = body.replace(/\bSystem\.(?:out|err)\.println\s*\(/g, 'println(');
    body = body.replace(/\bSystem\.(?:out|err)\.print\s*\(/g, 'print(');
    body = body.replace(/\bSystem\.(?:out|err)\.printf\s*\(/g, 'printf(');

    // Scanner (including separate declaration + assignment and optional java.util. prefix)
    body = body.replace(/(?:java\.util\.)?Scanner\s+[a-zA-Z0-9_]+\s*=\s*new\s+(?:java\.util\.)?Scanner\s*\([^)]*\);/g, '// scanner init');
    body = body.replace(/(?:java\.util\.)?Scanner\s+([a-zA-Z0-9_]+)\s*;/g, 'let $1;');
    body = body.replace(/[a-zA-Z0-9_]+\s*=\s*new\s+(?:java\.util\.)?Scanner\s*\([^)]*\);/g, '// scanner init');
    body = body.replace(/[a-zA-Z0-9_]+\.nextInt\s*\(\)/g, 'readInt()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextLong\s*\(\)/g, 'readInt()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextDouble\s*\(\)/g, 'readDouble()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextFloat\s*\(\)/g, 'readDouble()');
    body = body.replace(/[a-zA-Z0-9_]+\.next\s*\(\)/g, 'readToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.nextLine\s*\(\)/g, 'readLine()');
    body = body.replace(/[a-zA-Z0-9_]+\.hasNextInt\s*\(\)/g, 'hasNextToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.hasNext\s*\(\)/g, 'hasNextToken()');
    body = body.replace(/[a-zA-Z0-9_]+\.close\s*\(\);?/g, '');

    // Primitive numeric type casts (e.g. (double) a / b, (int) x)
    body = body.replace(/(?<![A-Za-z0-9_])\(\s*(?:double|float)\s*\)\s*/g, '');
    body = body.replace(/(?<![A-Za-z0-9_])\(\s*(?:int|long|short|byte)\s*\)\s*(\([^()]+\)|[A-Za-z0-9_.]+(?:\([^()]*\))?)/g, 'Math.trunc($1)');

    // Arrays (convert before scalar types so type[] and type var[] are handled cleanly)
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\]\[(.*?)\];/g, 'let $1 = Array.from({length: $2}, () => new Array($3).fill(0));');
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);');
    body = body.replace(/(?:int|double|float|long|short|byte|boolean|char|String)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*new\s+[a-zA-Z0-9_]+\[(.*?)\];/g, 'let $1 = new Array($2).fill(0);');
    body = body.replace(/([a-zA-Z0-9_]+)\[\]\s+([a-zA-Z0-9_]+)\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];');
    body = body.replace(/([a-zA-Z0-9_]+)\s+([a-zA-Z0-9_]+)\[\]\s*=\s*\{(.*?)\};/g, 'let $2 = [$3];');
    body = body.replace(/Arrays\.sort\s*\((.*?)\);/g, '$1.sort((a,b)=>a-b);');
    body = body.replace(/\.length\(\)/g, '.length');

    // for-loop initializers (e.g., for (int i = 0; i < n; i++))
    body = body.replace(/\bfor\s*\(\s*(?:int|long|double|float|short|byte|char|String)\s+/g, 'for (let ');

    // Scalar & multi-variable declarations (supports single and comma-separated like: int a,b,c,d; or int a = 1, b = 2;)
    const declRegex = /(^|[;{}\n])([ \t]*)(?:final\s+)?(?:int|double|float|long|short|byte|boolean|char|String|StringBuilder|ArrayList<[^>]+>)\s+(?![a-zA-Z0-9_]+\s*\()([^;{}\n]+);/g;
    for (let pass = 0; pass < 10; pass++) {
      const nextBody = body.replace(declRegex, '$1$2let $3;');
      if (nextBody === body) break;
      body = nextBody;
    }

    // Fallback single-variable declaration replacement
    const types = ['int', 'double', 'float', 'long', 'short', 'byte', 'boolean', 'char', 'String', 'StringBuilder', 'ArrayList<.*?>'];
    types.forEach((t) => {
      const typeReg = new RegExp(`\\b${t}\\s+([a-zA-Z0-9_]+)(\\s*=\\s*|\\s*;)`, 'g');
      body = body.replace(typeReg, 'let $1$2');
    });

    // String helpers
    body = body.replace(/\bString\.valueOf\s*\(/g, 'String(');
    body = body.replace(/\.charAt\((.*?)\)/g, '[$1]');
    body = body.replace(/\.equals\((.*?)\)/g, '== $1');
    body = body.replace(/\.equalsIgnoreCase\((.*?)\)/g, '.toLowerCase() == ($1).toLowerCase()');
    body = body.replace(/\.substring\((.*?)\)/g, '.slice($1)');

    // Math
    body = body.replace(/Math\.max\((.*?)\)/g, 'Math.max($1)');
    body = body.replace(/Math\.min\((.*?)\)/g, 'Math.min($1)');
    body = body.replace(/Math\.sqrt\((.*?)\)/g, 'Math.sqrt($1)');
    body = body.replace(/Math\.pow\((.*?)\)/g, 'Math.pow($1)');
    body = body.replace(/Math\.abs\((.*?)\)/g, 'Math.abs($1)');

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

    const printf = (format: string, ...args: any[]) => {
      let idx = 0;
      let formatted = String(format)
        .replace(/%n/g, '\n')
        .replace(/%%|%(?:\.(\d+))?([difs])/g, (full, dec, spec) => {
          if (full === '%%') return '%';
          const val = args[idx++];
          if (spec === 'f' && dec !== undefined) {
            return Number(val ?? 0).toFixed(Number(dec));
          }
          return val ?? '';
        });
      const parts = formatted.split('\n');
      for (let i = 0; i < parts.length - 1; i++) {
        println(parts[i]);
      }
      print(parts[parts.length - 1]);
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
    };

    const FloatHelper = {
      parseFloat: DoubleHelper.parseDouble,
      toString: DoubleHelper.toString,
    };

    const LongHelper = {
      parseLong: IntegerHelper.parseInt,
      toString: IntegerHelper.toString,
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
        body
      );
      runnerFn(
        println,
        print,
        printf,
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
        LongHelper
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
