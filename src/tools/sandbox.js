// Recovered from dist/portable.cjs (v2.1.1 security-patched) — src/tools/sandbox.js

function isIdStart(c) {
  return /[A-Za-z_$]/.test(c);
}
function isIdPart(c) {
  return /[A-Za-z0-9_$]/.test(c);
}
function unescape1(c) {
  switch (c) {
    case "n":
      return "\n";
    case "t":
      return "	";
    case "r":
      return "\r";
    case "0":
      return "\0";
    case "b":
      return "\b";
    case "f":
      return "\f";
    default:
      return c ?? "";
  }
}
function scanTemplate(src, start) {
  let i = start + 1;
  const chunks = [];
  const exprs = [];
  let cur = "";
  while (i < src.length && src[i] !== "`") {
    if (src[i] === "\\") {
      cur += unescape1(src[i + 1]);
      i += 2;
      continue;
    }
    if (src[i] === "$" && src[i + 1] === "{") {
      let depth = 1;
      let j = i + 2;
      let inStr = null;
      while (j < src.length) {
        const ch = src[j];
        if (inStr) {
          if (ch === "\\") {
            j += 2;
            continue;
          }
          if (ch === inStr) inStr = null;
          j++;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          j++;
          continue;
        }
        if (ch === "`") {
          const inner = scanTemplate(src, j);
          j = inner.end;
          continue;
        }
        if (ch === "{") depth++;
        if (ch === "}") {
          depth--;
          if (depth === 0) break;
        }
        j++;
      }
      if (depth !== 0) throw new SandboxError("unterminated ${...} in template");
      chunks.push(cur);
      cur = "";
      exprs.push(src.slice(i + 2, j));
      i = j + 1;
      continue;
    }
    cur += src[i];
    i++;
  }
  if (i >= src.length) throw new SandboxError("unterminated template literal");
  chunks.push(cur);
  return { chunks, exprs, end: i + 1 };
}
function tokenize(src) {
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === " " || c === "	" || c === "\r" || c === "\n") {
      i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const end = src.indexOf("*/", i + 2);
      if (end === -1) throw new SandboxError("unterminated comment");
      i = end + 2;
      continue;
    }
    if (/[0-9]/.test(c) || c === "." && /[0-9]/.test(src[i + 1] || "")) {
      let j = i;
      if (c === "0" && (src[i + 1] === "x" || src[i + 1] === "X")) {
        j = i + 2;
        while (j < n && /[0-9a-fA-F]/.test(src[j])) j++;
        toks.push({ t: "num", v: String(parseInt(src.slice(i, j), 16)), pos: i });
        i = j;
        continue;
      }
      while (j < n && /[0-9._eE]/.test(src[j])) {
        if (src[j] === "_" && /[0-9]/.test(src[j + 1] || "")) {
          j++;
          continue;
        }
        if ((src[j] === "e" || src[j] === "E") && (src[j + 1] === "+" || src[j + 1] === "-")) j++;
        j++;
      }
      toks.push({ t: "num", v: src.slice(i, j).replace(/_/g, ""), pos: i });
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      let out = "";
      while (j < n && src[j] !== c) {
        if (src[j] === "\\") {
          out += unescape1(src[j + 1]);
          j += 2;
        } else {
          out += src[j];
          j++;
        }
        if (out.length > 2e5) throw new SandboxError("string literal too long");
      }
      if (j >= n) throw new SandboxError("unterminated string");
      toks.push({ t: "str", v: out, pos: i });
      i = j + 1;
      continue;
    }
    if (c === "`") {
      const parsed = scanTemplate(src, i);
      toks.push({ t: "tpl", v: "", tpl: parsed, pos: i });
      i = parsed.end;
      continue;
    }
    if (isIdStart(c)) {
      let j = i;
      while (j < n && isIdPart(src[j])) j++;
      const word = src.slice(i, j);
      if (BANNED.has(word)) {
        throw new SandboxError(`"${word}" is not supported in the Jinx sandbox`);
      }
      toks.push({ t: KEYWORDS.has(word) ? "kw" : "id", v: word, pos: i });
      i = j;
      continue;
    }
    let matched = false;
    for (const p of PUNCS) {
      if (src.startsWith(p, i)) {
        toks.push({ t: "punc", v: p, pos: i });
        i += p.length;
        matched = true;
        break;
      }
    }
    if (!matched) throw new SandboxError(`unexpected character "${c}"`);
  }
  toks.push({ t: "eof", v: "", pos: n });
  return toks;
}
function newEnv(parent) {
  return { vars: /* @__PURE__ */ new Map(), parent };
}
function lookup(env, name) {
  let e = env;
  while (e) {
    const hit = e.vars.get(name);
    if (hit) return hit;
    e = e.parent;
  }
  return null;
}
function setVar(env, name, value, asConst = false) {
  const cur = lookup(env, name);
  if (cur) {
    if (cur.const) throw new SandboxError(`cannot reassign const "${name}"`);
    cur.value = value;
    return;
  }
  env.vars.set(name, { value, const: asConst });
}
function checkArr(len) {
  if (len > 1e5) throw new SandboxError("array too large (sandbox limit 100k items)");
}
function checkStr(s) {
  if (s.length > 2e6) throw new SandboxError("string too long (sandbox limit)");
}
function mustFn(f) {
  if (!(f && f.__jfn) && typeof f !== "function") {
    throw new SandboxError("callback must be a function");
  }
}
function callFn(f, args) {
  if (f && f.__jfn) {
    const jf = f;
    const env = newEnv(jf.env);
    jf.params.forEach((p, i) => env.vars.set(p, { value: args[i], const: false }));
    const stmts = jf.body.k === "Block" ? jf.body.body : [jf.body];
    try {
      let last = void 0;
      for (const st of stmts) last = evaluate(st, env, RT);
      return last;
    } catch (e) {
      if (e instanceof ReturnSignal) return e.value;
      throw e;
    }
  }
  if (typeof f === "function") return f(args);
  throw new SandboxError("not a function");
}
function toDisplay(v) {
  if (v === null) return "null";
  if (v === void 0) return "undefined";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return JSONstringifySafe(v);
  if (v && v.__jfn) return "[function]";
  if (typeof v === "function") return "[native function]";
  return JSONstringifySafe(v);
}
function JSONstringifySafe(v) {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}
function nu2(v) {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v === null || v === void 0) return 0;
  if (typeof v === "string") {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
    throw new SandboxError(`cannot use non-numeric string "${v.slice(0, 20)}" in arithmetic`);
  }
  if (Array.isArray(v)) throw new SandboxError("cannot use an array in arithmetic");
  throw new SandboxError("cannot use object in arithmetic");
}
function eq(l, r) {
  if (l === r) return true;
  if (l === null && r === void 0) return true;
  if (l === void 0 && r === null) return true;
  if (Array.isArray(l) && Array.isArray(r)) {
    if (l.length !== r.length) return false;
    for (let i = 0; i < l.length; i++) if (!eq(l[i], r[i])) return false;
    return true;
  }
  if (typeof l === "object" && typeof r === "object" && l && r && !Array.isArray(l) && !Array.isArray(r)) {
    const lk = Object.keys(l);
    const rk = Object.keys(r);
    if (lk.length !== rk.length) return false;
    for (const k of lk) if (!eq(l[k], r[k])) return false;
    return true;
  }
  return false;
}
function ltGt(l, r, less, orEq = false) {
  let a;
  let b;
  if (typeof l === "string" && typeof r === "string") {
    a = l;
    b = r;
  } else {
    a = nu2(l);
    b = nu2(r);
  }
  return less ? orEq ? a <= b : a < b : orEq ? a >= b : a > b;
}
function nu(v, def = 0) {
  if (v === void 0 || v === null) return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function getMember(obj, key) {
  if (Array.isArray(obj)) {
    const ks = String(key);
    if (/^-?\d+$/.test(ks)) {
      const idx = Number(ks);
      return idx >= 0 ? obj[idx] : void 0;
    }
    if (ks === "length") return obj.length;
    const m = ARRAY_METHODS[ks];
    if (m) return (args) => m(obj, ...args);
    throw new SandboxError(`unsupported array property "${ks}"`);
  }
  if (typeof obj === "string") {
    const ks = String(key);
    if (/^-?\d+$/.test(ks)) {
      const idx = Number(ks);
      return idx >= 0 ? obj[idx] : void 0;
    }
    if (ks === "length") return obj.length;
    const m = STRING_METHODS[ks];
    if (m) return (args) => m(obj, ...args);
    throw new SandboxError(`unsupported string method "${ks}"`);
  }
  if (typeof obj === "number") {
    if (String(key) === "toString") return (args) => String(obj);
    throw new SandboxError(`numbers have no properties ("${String(key)}")`);
  }
  if (obj && typeof obj === "object") {
    const ks = String(key);
    if (ks === "toString") return (args) => JSONstringifySafe(obj);
    const m = OBJECT_METHODS[ks];
    if (m) return (args) => m(obj, ...args);
    const o = obj;
    return Object.prototype.hasOwnProperty.call(o, ks) ? o[ks] : void 0;
  }
  throw new SandboxError(`cannot read "${String(key)}" of ${toDisplay(obj)}`);
}
function evaluate(node, env, rt) {
  if (node === null || node === void 0) return void 0;
  rt.tick();
  switch (node.k) {
    case "Num":
      return node.v;
    case "Str": {
      checkStr(node.v);
      return node.v;
    }
    case "Bool":
      return node.v;
    case "Null":
      return null;
    case "Undefined":
      return void 0;
    case "Template": {
      let out = "";
      for (let i = 0; i < Math.max(node.chunks.length, node.exprs.length); i++) {
        if (i < node.chunks.length) out += node.chunks[i];
        if (i < node.exprs.length) {
          const sub = ensureParsed(node, i);
          out += sub ? toDisplay(evaluate(sub, env, rt)) : "";
        }
      }
      checkStr(out);
      return out;
    }
    case "Arr": {
      const out = [];
      node.items.forEach((it, i) => {
        if (node.spreads[i]) {
          const v = evaluate(it, env, rt);
          if (!Array.isArray(v)) throw new SandboxError("spread requires an array");
          out.push(...v);
        } else {
          out.push(evaluate(it, env, rt));
        }
      });
      checkArr(out.length);
      return out;
    }
    case "Obj": {
      const out = {};
      for (const p of node.props) {
        const key = p.computed ? String(evaluate(p.keyExpr, env, rt)) : p.key;
        out[key] = evaluate(p.value, env, rt);
        if (Object.keys(out).length > 1e4) throw new SandboxError("object too large");
      }
      return out;
    }
    case "Ident": {
      const hit = lookup(env, node.name);
      if (!hit) throw new SandboxError(`${node.name} is not defined`);
      return hit.value;
    }
    case "Func": {
      const jf = { __jfn: true, params: node.params, body: node.body, env };
      if (node.name) setVar(env, node.name, jf);
      return jf;
    }
    case "Arrow": {
      const jf = { __jfn: true, params: node.params, body: node.body, env };
      return jf;
    }
    case "Member": {
      const obj = evaluate(node.obj, env, rt);
      if (obj === null || obj === void 0) {
        if (node.optional) return void 0;
        throw new SandboxError(`cannot read "${node.computed ? "[...]" : node.name}" of ${obj === null ? "null" : "undefined"}`);
      }
      const key = node.computed ? evaluate(node.prop, env, rt) : node.name;
      return getMember(obj, key);
    }
    case "Call": {
      rt.depth++;
      if (rt.depth > rt.maxDepth) {
        rt.depth--;
        throw new SandboxError("call depth exceeded (deep recursion?)");
      }
      try {
        const fn = evaluate(node.fn, env, rt);
        const args = [];
        node.args.forEach((a, i) => {
          if (node.spreads[i]) {
            const v = evaluate(a, env, rt);
            if (!Array.isArray(v)) throw new SandboxError("spread requires an array");
            args.push(...v);
          } else {
            args.push(evaluate(a, env, rt));
          }
        });
        if (fn && fn.__jfn) {
          const jf = fn;
          const callEnv = newEnv(jf.env);
          jf.params.forEach((p, i) => callEnv.vars.set(p, { value: args[i], const: false }));
          const stmts = jf.body.k === "Block" ? jf.body.body : [jf.body];
          try {
            let last = void 0;
            for (const st of stmts) last = evaluate(st, callEnv, rt);
            return last;
          } catch (e) {
            if (e instanceof ReturnSignal) return e.value;
            throw e;
          }
        }
        if (typeof fn === "function") return fn(args);
        throw new SandboxError("not a function");
      } finally {
        rt.depth--;
      }
    }
    case "Unary": {
      const v = evaluate(node.arg, env, rt);
      switch (node.op) {
        case "!":
          return !v;
        case "-":
          return -nu2(v);
        case "+":
          return Number(v) || 0;
        case "~":
          return ~nu2(v);
        default:
          throw new SandboxError(`unknown unary ${node.op}`);
      }
    }
    case "Typeof": {
      const v = evaluate(node.arg, env, rt);
      if (v === null) return "object";
      if (v && v.__jfn) return "function";
      if (typeof v === "function") return "function";
      return typeof v;
    }
    case "Update": {
      const old = Number(evaluate(node.target, env, rt));
      const next = node.op === "++" ? old + 1 : old - 1;
      storeMember(node.target, env, rt, next);
      return node.prefix ? next : old;
    }
    case "Bin": {
      if (node.op === "&&") return evaluate(node.left, env, rt) ? evaluate(node.right, env, rt) : false;
      if (node.op === "||") {
        const l2 = evaluate(node.left, env, rt);
        return l2 ? l2 : evaluate(node.right, env, rt);
      }
      if (node.op === "??") {
        const l2 = evaluate(node.left, env, rt);
        return l2 !== null && l2 !== void 0 ? l2 : evaluate(node.right, env, rt);
      }
      const l = evaluate(node.left, env, rt);
      const r = evaluate(node.right, env, rt);
      return binop(node.op, l, r);
    }
    case "Cond":
      return evaluate(node.test, env, rt) ? evaluate(node.then, env, rt) : evaluate(node.alt, env, rt);
    case "Seq": {
      evaluate(node.first, env, rt);
      return evaluate(node.second, env, rt);
    }
    case "Assign": {
      let value;
      if (node.op === "=") {
        value = evaluate(node.value, env, rt);
      } else {
        const cur = evaluate(node.target, env, rt);
        const rhs = evaluate(node.value, env, rt);
        switch (node.op) {
          case "+=":
            value = typeof cur === "string" || typeof rhs === "string" ? toDisplay(cur) + toDisplay(rhs) : nu2(cur) + nu2(rhs);
            break;
          case "-=":
            value = nu2(cur) - nu2(rhs);
            break;
          case "*=":
            value = nu2(cur) * nu2(rhs);
            break;
          case "/=":
            value = nu2(cur) / nu2(rhs);
            break;
          case "%=":
            value = nu2(cur) % nu2(rhs);
            break;
          case "**=":
            value = Math.pow(nu2(cur), nu2(rhs));
            break;
          default:
            throw new SandboxError(`unknown assign ${node.op}`);
        }
        if (typeof value === "string") checkStr(value);
      }
      storeMember(node.target, env, rt, value);
      return value;
    }
    // ── statements ──
    case "Block":
      return runBody(node.body, newEnv(env), rt);
    case "Empty":
      return void 0;
    case "ExprStmt":
      return evaluate(node.expr, env, rt);
    case "VarDecl": {
      for (const d of node.decls) {
        const value = d.init ? evaluate(d.init, env, rt) : void 0;
        bindPattern(d.target, value, env, rt, node.kind === "const");
      }
      return void 0;
    }
    case "If":
      return evaluate(node.test, env, rt) ? evaluate(node.then, env, rt) : node.alt ? evaluate(node.alt, env, rt) : void 0;
    case "While": {
      let guard = 0;
      while (evaluate(node.test, env, rt)) {
        rt.tick();
        if (++guard > 1e6) throw new SandboxError("while loop exceeded 1M iterations");
        try {
          if (node.body.k === "Block") runBody(node.body.body, newEnv(env), rt);
          else evaluate(node.body, env, rt);
        } catch (e) {
          if (e instanceof BreakSignal) break;
          if (e instanceof ContinueSignal) continue;
          throw e;
        }
      }
      return void 0;
    }
    case "For": {
      const fenv = newEnv(env);
      if (node.init) evaluate(node.init, fenv, rt);
      for (; ; ) {
        rt.tick();
        if (node.test && !evaluate(node.test, fenv, rt)) break;
        try {
          if (node.body.k === "Block") runBody(node.body.body, newEnv(fenv), rt);
          else evaluate(node.body, fenv, rt);
        } catch (e) {
          if (e instanceof BreakSignal) break;
          if (!(e instanceof ContinueSignal)) throw e;
        }
        if (node.upd) evaluate(node.upd, fenv, rt);
      }
      return void 0;
    }
    case "ForOf": {
      const fenv = newEnv(env);
      const iter = evaluate(node.iter, fenv, rt);
      let seq;
      if (Array.isArray(iter)) seq = iter.slice();
      else if (typeof iter === "string") seq = [...iter];
      else throw new SandboxError("for-of requires an array or string");
      for (const item of seq) {
        rt.tick();
        if (node.decl) {
          fenv.vars.delete(node.iterVar);
          setVar(fenv, node.iterVar, item, true);
        } else {
          const existing = lookup(fenv, node.iterVar);
          if (existing) existing.value = item;
          else setVar(fenv, node.iterVar, item);
        }
        try {
          if (node.body.k === "Block") runBody(node.body.body, newEnv(fenv), rt);
          else evaluate(node.body, fenv, rt);
        } catch (e) {
          if (e instanceof BreakSignal) break;
          if (!(e instanceof ContinueSignal)) throw e;
        }
      }
      return void 0;
    }
    case "Return":
      throw new ReturnSignal(node.arg ? evaluate(node.arg, env, rt) : void 0);
    case "Break":
      throw new BreakSignal();
    case "Continue":
      throw new ContinueSignal();
    case "Throw": {
      const v = evaluate(node.arg, env, rt);
      throw new SandboxError(typeof v === "string" ? v : toDisplay(v));
    }
    case "Try": {
      try {
        runBody(node.block.body, newEnv(env), rt);
      } catch (e) {
        if (e instanceof BreakSignal || e instanceof ContinueSignal || e instanceof ReturnSignal) throw e;
        if (node.handler) {
          const henv = newEnv(env);
          if (node.param) henv.vars.set(node.param, { value: e instanceof Error ? e.message : String(e), const: false });
          runBody(node.handler.body, henv, rt);
        }
      } finally {
        if (node.finalizer) runBody(node.finalizer.body, newEnv(env), rt);
      }
      return void 0;
    }
    default:
      throw new SandboxError(`unsupported construct: ${node.k}`);
  }
}
function binop(op, l, r) {
  switch (op) {
    case "+": {
      if (typeof l === "string" || typeof r === "string") {
        const out = toDisplay(l) + toDisplay(r);
        checkStr(out);
        return out;
      }
      return nu2(l) + nu2(r);
    }
    case "-":
      return nu2(l) - nu2(r);
    case "*":
      return nu2(l) * nu2(r);
    case "/": {
      const d = nu2(r);
      if (d === 0) return NaN;
      return nu2(l) / d;
    }
    case "%":
      return nu2(l) % nu2(r);
    case "**":
      return Math.pow(nu2(l), nu2(r));
    case "==":
    case "===":
      return eq(l, r);
    case "!=":
    case "!==":
      return !eq(l, r);
    case "<":
      return ltGt(l, r, true);
    case "<=":
      return ltGt(l, r, true, true);
    case ">":
      return ltGt(l, r, false);
    case ">=":
      return ltGt(l, r, false, true);
    case "&":
      return (toInt(l) & toInt(r)) >>> 0;
    case "|":
      return (toInt(l) | toInt(r)) >>> 0;
    case "^":
      return (toInt(l) ^ toInt(r)) >>> 0;
    case "<<":
      return toInt(l) << toInt(r) >>> 0;
    case ">>":
      return toInt(l) >> toInt(r);
    default:
      throw new SandboxError(`unknown operator ${op}`);
  }
}
function toInt(v) {
  return Number(v) | 0;
}
function storeMember(target, env, rt, value) {
  if (target.k === "Ident") {
    setVar(env, target.name, value);
    return;
  }
  if (target.k === "Member") {
    const obj = evaluate(target.obj, env, rt);
    const key = target.computed ? evaluate(target.prop, env, rt) : target.name;
    if (obj === null || obj === void 0) throw new SandboxError(`cannot set "${String(key)}" of null/undefined`);
    if (typeof obj === "string") throw new SandboxError("strings are immutable");
    if (typeof obj === "number") throw new SandboxError("numbers are immutable");
    if (Array.isArray(obj)) {
      const ks = String(key);
      if (ks === "length" || ARRAY_METHODS[ks]) throw new SandboxError(`cannot assign to array builtin "${ks}"`);
      if (/^\d+$/.test(ks)) {
        const idx = Number(ks);
        obj[idx] = value;
        checkArr(obj.length);
        return;
      }
      obj[ks] = value;
      return;
    }
    if (obj && typeof obj === "object") {
      obj[String(key)] = value;
      if (Object.keys(obj).length > 1e4) throw new SandboxError("object too large");
      return;
    }
    throw new SandboxError("invalid assignment target");
  }
  throw new SandboxError("invalid assignment target");
}
function bindPattern(target, value, env, rt, asConst) {
  if (target.k === "Ident") {
    setVar(env, target.name, value, asConst);
    return;
  }
  if (target.k === "ArrPattern") {
    if (!Array.isArray(value)) throw new SandboxError("array destructuring requires an array");
    let idx = 0;
    let restUsed = false;
    for (const it of target.items) {
      if (restUsed) throw new SandboxError("rest element must be last");
      if (it.rest) {
        setVar(env, it.name, value.slice(idx), asConst);
        restUsed = true;
        continue;
      }
      let v = value[idx];
      if (v === void 0 && it.def) v = evaluate(it.def, env, rt);
      setVar(env, it.name, v, asConst);
      idx++;
    }
    return;
  }
  if (target.k === "ObjPattern") {
    if (typeof value !== "object" || value === null) throw new SandboxError("object destructuring requires an object");
    for (const p of target.props) {
      let v = value[p.source];
      if (v === void 0 && p.def) v = evaluate(p.def, env, rt);
      setVar(env, p.name, v, asConst);
    }
    return;
  }
  throw new SandboxError("unsupported binding");
}
function ensureParsed(node, i) {
  if (!node.__parsed) node.__parsed = [];
  if (!node.__parsed[i]) {
    node.__parsed[i] = new Parser(node.exprs[i]).parseAssign();
  }
  return node.__parsed[i];
}
function runBody(stmts, env, rt) {
  let last = void 0;
  for (const st of stmts) last = evaluate(st, env, rt);
  return last;
}
function runSandbox(code, maxOps = 4e5, maxDepth = 64) {
  const prevRt = RT;
  const rt = new Runtime(maxOps, maxDepth);
  RT = rt;
  try {
    const global = newEnv(null);
    const def = (name, v) => global.vars.set(name, { value: v, const: false });
    const print = (...a) => {
      if (rt.logs.length < 80) rt.logs.push(a.map(toDisplay).join(" ").slice(0, 400));
    };
    def("print", (args) => {
      print(...args);
      return void 0;
    });
    def("console", {
      log: (args) => {
        print(...args);
        return void 0;
      },
      warn: (args) => {
        print(...args);
        return void 0;
      },
      error: (args) => {
        print(...args);
        return void 0;
      },
      info: (args) => {
        print(...args);
        return void 0;
      }
    });
    const mathTable = {
      abs: Math.abs,
      ceil: Math.ceil,
      floor: Math.floor,
      round: Math.round,
      trunc: Math.trunc,
      sign: Math.sign,
      sqrt: Math.sqrt,
      cbrt: Math.cbrt,
      pow: Math.pow,
      exp: Math.exp,
      log: Math.log,
      log2: Math.log2,
      log10: Math.log10,
      min: (...a) => Math.min(...a),
      max: (...a) => Math.max(...a),
      random: () => Math.random(),
      hypot: (...a) => Math.hypot(...a),
      sin: Math.sin,
      cos: Math.cos,
      tan: Math.tan,
      asin: Math.asin,
      acos: Math.acos,
      atan: Math.atan,
      atan2: Math.atan2,
      PI: Math.PI,
      E: Math.E
    };
    def("Math", wrapStatic(mathTable));
    def("JSON", {
      parse: (args) => {
        try {
          return JSON.parse(String(args[0]));
        } catch (e) {
          throw new SandboxError("JSON.parse failed: " + (e instanceof Error ? e.message : "bad json"));
        }
      },
      stringify: (args) => {
        const v = args[0] === void 0 ? null : args[0];
        const indent = args[1] === void 0 ? void 0 : Math.max(0, Math.min(8, Number(args[1]) || 0));
        const out = JSON.stringify(v, null, indent) ?? "null";
        checkStr(out);
        return out;
      }
    });
    def("Object", {
      keys: (a) => Object.keys(coerceObj(a[0])),
      values: (a) => Object.values(coerceObj(a[0])),
      entries: (a) => Object.entries(coerceObj(a[0])),
      assign: (a) => {
        const t = coerceObj(a[0]);
        for (let i = 1; i < a.length; i++) Object.assign(t, coerceObj(a[i]));
        return t;
      },
      fromEntries: (a) => {
        const arr = a[0];
        if (!Array.isArray(arr)) throw new SandboxError("Object.fromEntries requires an array");
        const out = {};
        for (const pair of arr) {
          if (!Array.isArray(pair)) throw new SandboxError("fromEntries items must be [key, value]");
          out[String(pair[0])] = pair[1];
        }
        return out;
      }
    });
    def("Array", {
      isArray: (a) => Array.isArray(a[0]),
      of: (a) => {
        checkArr(a.length);
        return a.slice();
      },
      from: (a) => {
        const src = a[0];
        if (Array.isArray(src)) return src.slice();
        if (typeof src === "string") return [...src];
        throw new SandboxError("Array.from supports arrays and strings only");
      }
    });
    def("Number", wrapStatic({
      isInteger: (x) => Number.isInteger(x),
      isFinite: (x) => Number.isFinite(x),
      isNaN: (x) => Number.isNaN(x),
      MAX_SAFE_INTEGER: Number.MAX_SAFE_INTEGER,
      EPSILON: Number.EPSILON
    }));
    def("String", wrapStatic({
      fromCharCode: (...c) => String.fromCharCode(...c)
    }));
    def("parseInt", (a) => parseInt(String(a[0]), a[1] === void 0 ? 10 : parseInt(String(a[1]))));
    def("parseFloat", (a) => parseFloat(String(a[0])));
    def("isNaN", (a) => Number.isNaN(Number(a[0])));
    def("isFinite", (a) => Number.isFinite(Number(a[0])));
    const parser = new Parser(code);
    const program = parser.parseProgram();
    let value;
    try {
      value = runBody(program, newEnv(global), rt);
    } catch (e) {
      if (e instanceof ReturnSignal) value = e.value;
      else throw e;
    }
    return { result: value, logs: rt.logs };
  } finally {
    RT = prevRt;
  }
}
function coerceObj(v) {
  if (v && typeof v === "object" && !Array.isArray(v)) return v;
  throw new SandboxError("expected an object");
}
function wrapStatic(table) {
  const out = {};
  for (const [k, v] of Object.entries(table)) {
    if (typeof v === "function") {
      out[k] = (args) => v(...args);
    } else {
      out[k] = v;
    }
  }
  return out;
}
var SandboxError = class extends Error {
  constructor(msg) {
    super(msg);
    this.name = "SandboxError";
  }
};
var KEYWORDS = /* @__PURE__ */ new Set([
  "var",
  "let",
  "const",
  "function",
  "return",
  "if",
  "else",
  "for",
  "of",
  "while",
  "break",
  "continue",
  "true",
  "false",
  "null",
  "undefined",
  "typeof",
  "try",
  "catch",
  "finally",
  "throw"
]);
var BANNED = /* @__PURE__ */ new Set([
  "new",
  "class",
  "async",
  "await",
  "import",
  "export",
  "this",
  "super",
  "yield",
  "with",
  "debugger",
  "delete",
  "in",
  "instanceof",
  "extends",
  "enum"
]);
var PUNCS = [
  "...",
  "=>",
  "===",
  "!==",
  "==",
  "!=",
  "<=",
  ">=",
  "&&",
  "||",
  "??",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "**=",
  "**",
  "++",
  "--",
  "?.",
  "<<",
  ">>",
  "&",
  "|",
  "^",
  "~",
  "!",
  "{",
  "}",
  "(",
  ")",
  "[",
  "]",
  ";",
  ",",
  ".",
  "?",
  ":",
  "<",
  ">",
  "+",
  "-",
  "*",
  "/",
  "%",
  "="
];
var Parser = class _Parser {
  toks;
  i = 0;
  constructor(src) {
    this.toks = tokenize(src);
  }
  peek(k = 0) {
    return this.toks[Math.min(this.i + k, this.toks.length - 1)];
  }
  next() {
    return this.toks[this.i++];
  }
  at(t) {
    const tk = this.peek();
    return (tk.t === "punc" || tk.t === "kw") && tk.v === t;
  }
  eat(t) {
    if (this.at(t)) {
      this.i++;
      return true;
    }
    return false;
  }
  expect(t) {
    if (!this.eat(t)) {
      const tk = this.peek();
      throw new SandboxError(`expected "${t}" but found "${tk.v || "end of code"}"`);
    }
  }
  semi() {
    this.eat(";");
  }
  parseProgram() {
    const stmts = [];
    while (this.peek().t !== "eof") stmts.push(this.parseStatement());
    return stmts;
  }
  parseStatement() {
    const tk = this.peek();
    if (tk.t === "punc") {
      if (tk.v === "{") return this.parseBlock();
      if (tk.v === ";") {
        this.next();
        return { k: "Empty" };
      }
    }
    if (tk.t === "kw") {
      switch (tk.v) {
        case "var":
        case "let":
        case "const":
          return this.parseVarDecl();
        case "function":
          return this.parseFunction();
        case "if":
          return this.parseIf();
        case "for":
          return this.parseFor();
        case "while":
          return this.parseWhile();
        case "return": {
          this.next();
          if (this.at(";") || this.at("}") || this.peek().t === "eof") return { k: "Return", arg: null };
          const arg = this.parseExpression();
          this.semi();
          return { k: "Return", arg };
        }
        case "break":
          this.next();
          return { k: "Break" };
        case "continue":
          this.next();
          return { k: "Continue" };
        case "throw": {
          this.next();
          const arg = this.parseExpression();
          this.semi();
          return { k: "Throw", arg };
        }
        case "try":
          return this.parseTry();
        default:
          break;
      }
    }
    const expr = this.parseExpression();
    this.semi();
    return { k: "ExprStmt", expr };
  }
  parseBlock() {
    this.expect("{");
    const body = [];
    while (!this.at("}")) {
      if (this.peek().t === "eof") throw new SandboxError('missing "}"');
      body.push(this.parseStatement());
    }
    this.expect("}");
    return { k: "Block", body };
  }
  parseVarDecl() {
    const kind = this.next().v;
    const decls = [];
    for (; ; ) {
      let target;
      if (this.at("[") || this.at("{")) target = this.parsePattern();
      else target = { k: "Ident", name: this.parseIdent("variable name") };
      let init = null;
      if (this.eat("=")) init = this.parseAssign();
      decls.push({ target, init });
      if (!this.eat(",")) break;
    }
    this.semi();
    return { k: "VarDecl", kind, decls };
  }
  parsePattern() {
    if (this.eat("[")) {
      const items = [];
      while (!this.at("]")) {
        if (this.eat("...")) {
          items.push({ rest: true, name: this.parseIdent("rest name") });
        } else {
          const name = this.parseIdent("binding");
          let def = null;
          if (this.eat("=")) def = this.parseAssign();
          items.push({ name, def });
        }
        if (!this.eat(",")) break;
      }
      this.expect("]");
      return { k: "ArrPattern", items };
    }
    this.expect("{");
    const props = [];
    while (!this.at("}")) {
      const kt = this.peek();
      let source;
      if (kt.t === "id" || kt.t === "str" || kt.t === "num" || kt.t === "kw" && !BANNED.has(kt.v) && kt.v !== "true" && kt.v !== "false" && kt.v !== "null" && kt.v !== "undefined") {
        this.next();
        source = String(kt.v);
      } else {
        throw new SandboxError(`bad destructuring key "${kt.v}"`);
      }
      let name = source;
      if (this.eat(":")) name = this.parseIdent("binding");
      let def = null;
      if (this.eat("=")) def = this.parseAssign();
      props.push({ source, name, def });
      if (!this.eat(",")) break;
    }
    this.expect("}");
    return { k: "ObjPattern", props };
  }
  parseIdent(what) {
    const tk = this.peek();
    if (tk.t !== "id" && !(tk.t === "kw" && !RESERVED.has(tk.v) && !BANNED.has(tk.v))) {
      throw new SandboxError(`expected ${what}, found "${tk.v || "end"}"`);
    }
    if (BANNED.has(tk.v)) throw new SandboxError(`"${tk.v}" is not supported`);
    this.next();
    return tk.v;
  }
  parseFunction() {
    this.expect("function");
    let name = null;
    if (this.peek().t === "id") name = this.next().v;
    this.expect("(");
    const params = [];
    while (!this.at(")")) {
      params.push(this.parseIdent("parameter"));
      if (!this.eat(",")) break;
    }
    this.expect(")");
    const body = this.parseBlock();
    return { k: "Func", name, params, body };
  }
  parseIf() {
    this.expect("if");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    const then = this.parseStatement();
    let alt = null;
    if (this.eat("else")) alt = this.parseStatement();
    return { k: "If", test, then, alt };
  }
  parseFor() {
    this.expect("for");
    this.expect("(");
    const isDecl = this.at("var") || this.at("let") || this.at("const");
    const declKind = isDecl ? this.peek().v : null;
    const looksLikeForOf = (() => {
      for (let j = this.i; j < this.toks.length; j++) {
        const t = this.toks[j];
        if (t.t === "eof") return false;
        if (t.t === "punc" && (t.v === ";" || t.v === ")")) return false;
        if (t.t === "kw" && t.v === "of") return true;
      }
      return false;
    })();
    if (looksLikeForOf) {
      if (isDecl) this.next();
      const iterVar = this.parseIdent("loop variable");
      this.expect("of");
      const iter = this.parseExpression();
      this.expect(")");
      const body2 = this.parseStatement();
      return { k: "ForOf", decl: !!isDecl, iterVar, iter, body: body2 };
    }
    let init = null;
    if (isDecl) {
      this.next();
      const decls = [];
      for (; ; ) {
        let target;
        if (this.at("[") || this.at("{")) target = this.parsePattern();
        else target = { k: "Ident", name: this.parseIdent("variable name") };
        let initE = null;
        if (this.eat("=")) initE = this.parseAssign();
        decls.push({ target, init: initE });
        if (!this.eat(",")) break;
      }
      init = { k: "VarDecl", kind: declKind, decls };
    } else if (!this.at(";")) {
      init = { k: "ExprStmt", expr: this.parseExpression() };
    }
    this.expect(";");
    const test = this.at(";") ? null : this.parseExpression();
    this.expect(";");
    const upd = this.at(")") ? null : this.parseExpression();
    this.expect(")");
    const body = this.parseStatement();
    return { k: "For", init, test, upd, body };
  }
  parseWhile() {
    this.expect("while");
    this.expect("(");
    const test = this.parseExpression();
    this.expect(")");
    const body = this.parseStatement();
    return { k: "While", test, body };
  }
  parseTry() {
    this.expect("try");
    const block = this.parseBlock();
    let handler = null;
    let param = null;
    let finalizer = null;
    if (this.at("catch")) {
      this.next();
      if (this.eat("(")) {
        param = this.parseIdent("catch parameter");
        this.expect(")");
      }
      handler = this.parseBlock();
    }
    if (this.eat("finally")) finalizer = this.parseBlock();
    if (!handler && !finalizer) throw new SandboxError("try requires catch or finally");
    return { k: "Try", block, param, handler, finalizer };
  }
  // ─── expressions ───────────────────────────────────────────────────────
  parseExpression() {
    let left = this.parseAssign();
    while (this.at(",")) {
      this.next();
      const right = this.parseAssign();
      left = { k: "Seq", first: left, second: right };
    }
    return left;
  }
  parseAssign() {
    const left = this.parseTernary();
    const tk = this.peek();
    if (tk.t === "punc" && ["=", "+=", "-=", "*=", "/=", "%=", "**="].includes(tk.v)) {
      if (left.k !== "Ident" && left.k !== "Member") {
        throw new SandboxError("invalid assignment target (destructuring assignment is only allowed in var declarations)");
      }
      this.next();
      const right = this.parseAssign();
      return { k: "Assign", op: tk.v, target: left, value: right };
    }
    return left;
  }
  parseTernary() {
    const test = this.parseBinary(0);
    if (this.eat("?")) {
      const then = this.parseAssign();
      this.expect(":");
      const alt = this.parseAssign();
      return { k: "Cond", test, then, alt };
    }
    return test;
  }
  static LEVELS = [
    ["||", "??"],
    ["&&"],
    ["|"],
    ["^"],
    ["&"],
    ["==", "!=", "===", "!=="],
    ["<", "<=", ">", ">="],
    ["<<", ">>"],
    ["+", "-"],
    ["*", "/", "%"],
    ["**"]
  ];
  parseBinary(level) {
    if (level >= _Parser.LEVELS.length) return this.parseUnary();
    let left = this.parseBinary(level + 1);
    for (; ; ) {
      const tk = this.peek();
      const ops = _Parser.LEVELS[level];
      if (!(tk.t === "punc" && ops.includes(tk.v))) return left;
      this.next();
      const right = this.parseBinary(level + 1);
      left = { k: "Bin", op: tk.v, left, right };
    }
  }
  parseUnary() {
    const tk = this.peek();
    if (tk.t === "punc" && ["!", "-", "+", "~"].includes(tk.v)) {
      this.next();
      return { k: "Unary", op: tk.v, arg: this.parseUnary() };
    }
    if (tk.t === "punc" && (tk.v === "++" || tk.v === "--")) {
      this.next();
      return { k: "Update", op: tk.v, prefix: true, target: this.parseUnary() };
    }
    if (tk.t === "kw" && tk.v === "typeof") {
      this.next();
      return { k: "Typeof", arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }
  parsePostfix() {
    let e = this.parseCallMember();
    const tk = this.peek();
    if (tk.t === "punc" && (tk.v === "++" || tk.v === "--")) {
      this.next();
      e = { k: "Update", op: tk.v, prefix: false, target: e };
    }
    return e;
  }
  parseCallMember() {
    let e = this.parsePrimary();
    for (; ; ) {
      if (this.eat(".")) {
        const name = this.parseMemberName();
        e = { k: "Member", obj: e, name, computed: false };
      } else if (this.eat("?.")) {
        const name = this.parseMemberName();
        e = { k: "Member", obj: e, name, computed: false, optional: true };
      } else if (this.eat("[")) {
        const idx = this.parseExpression();
        this.expect("]");
        e = { k: "Member", obj: e, prop: idx, computed: true };
      } else if (this.eat("(")) {
        const args = [];
        const spreads = [];
        while (!this.at(")")) {
          if (this.eat("...")) {
            args.push(this.parseAssign());
            spreads.push(true);
          } else {
            args.push(this.parseAssign());
            spreads.push(false);
          }
          if (!this.eat(",")) break;
        }
        this.expect(")");
        e = { k: "Call", fn: e, args, spreads };
      } else {
        return e;
      }
    }
  }
  parseMemberName() {
    const tk = this.peek();
    if (tk.t === "id" || tk.t === "kw" && !BANNED.has(tk.v) && !RESERVED.has(tk.v)) {
      this.next();
      return tk.v;
    }
    throw new SandboxError(`expected property name, found "${tk.v || "end"}"`);
  }
  parsePrimary() {
    const tk = this.peek();
    if (tk.t === "num") {
      this.next();
      return { k: "Num", v: Number(tk.v) };
    }
    if (tk.t === "str") {
      this.next();
      return { k: "Str", v: tk.v };
    }
    if (tk.t === "tpl") {
      this.next();
      return { k: "Template", chunks: tk.tpl.chunks, exprs: tk.tpl.exprs };
    }
    if (tk.t === "kw") {
      switch (tk.v) {
        case "true":
          this.next();
          return { k: "Bool", v: true };
        case "false":
          this.next();
          return { k: "Bool", v: false };
        case "null":
          this.next();
          return { k: "Null" };
        case "undefined":
          this.next();
          return { k: "Undefined" };
        case "function":
          return this.parseFunction();
        default:
          break;
      }
    }
    if (tk.t === "punc") {
      if (tk.v === "(") {
        const save = this.i;
        this.next();
        const params = [];
        let ok = true;
        for (; ; ) {
          if (this.at(")")) break;
          if (this.peek().t === "id") {
            params.push(this.next().v);
          } else {
            ok = false;
            break;
          }
          if (this.eat(",")) continue;
          break;
        }
        if (ok && this.at(")")) {
          this.next();
          if (this.at("=>")) {
            this.next();
            const isBlock = this.at("{");
            const body = isBlock ? this.parseBlock() : { k: "Return", arg: this.parseAssign() };
            return { k: "Arrow", params, body, isBlock };
          }
        }
        this.i = save;
        this.next();
        const e = this.parseExpression();
        this.expect(")");
        return e;
      }
      if (tk.v === "[") {
        this.next();
        const items = [];
        const spreads = [];
        while (!this.at("]")) {
          if (this.eat("...")) {
            items.push(this.parseAssign());
            spreads.push(true);
          } else {
            items.push(this.parseAssign());
            spreads.push(false);
          }
          if (!this.eat(",")) break;
        }
        this.expect("]");
        return { k: "Arr", items, spreads };
      }
      if (tk.v === "{") {
        this.next();
        const props = [];
        while (!this.at("}")) {
          let key;
          let computed = false;
          let keyExpr = null;
          if (this.at("[")) {
            this.next();
            keyExpr = this.parseAssign();
            this.expect("]");
            computed = true;
            key = "";
          } else {
            const kt = this.peek();
            if (kt.t === "id" || kt.t === "str" || kt.t === "num" || kt.t === "kw" && !BANNED.has(kt.v) && !RESERVED.has(kt.v)) {
              this.next();
              key = String(kt.v);
            } else {
              throw new SandboxError(`bad object key "${kt.v}"`);
            }
          }
          if (this.eat(":")) {
            props.push({ key, computed, keyExpr, value: this.parseAssign() });
          } else {
            if (computed) throw new SandboxError("computed key requires a value");
            if (this.at("(")) {
              throw new SandboxError("shorthand methods are not supported; use foo: function() {...} or foo: () => {...}");
            }
            props.push({ key, computed: false, keyExpr: null, value: { k: "Ident", name: key } });
          }
          if (!this.eat(",")) break;
        }
        this.expect("}");
        return { k: "Obj", props };
      }
    }
    if (tk.t === "id") {
      const name = this.next().v;
      if (this.at("=>")) {
        this.next();
        const isBlock = this.at("{");
        const body = isBlock ? this.parseBlock() : { k: "Return", arg: this.parseAssign() };
        return { k: "Arrow", params: [name], body, isBlock };
      }
      return { k: "Ident", name };
    }
    throw new SandboxError(`unexpected "${tk.v || "end of code"}"`);
  }
};
var RESERVED = /* @__PURE__ */ new Set(["true", "false", "null", "undefined", "this", "of"]);
var BreakSignal = class {
};
var ContinueSignal = class {
};
var ReturnSignal = class {
  constructor(value) {
    this.value = value;
  }
  value;
};
var RT = null;
var Runtime = class {
  ops = 0;
  maxOps;
  depth = 0;
  maxDepth;
  logs;
  constructor(maxOps, maxDepth) {
    this.maxOps = maxOps;
    this.maxDepth = maxDepth;
    this.logs = [];
  }
  tick() {
    if (++this.ops > this.maxOps) {
      throw new SandboxError(`op budget exceeded (${this.maxOps}) \u2014 code too heavy or infinite loop`);
    }
  }
};
var ARRAY_METHODS = {
  push: (a, ...rest) => {
    checkArr(a.length + rest.length);
    a.push(...rest);
    return a.length;
  },
  pop: (a) => a.pop(),
  shift: (a) => a.shift(),
  unshift: (a, ...rest) => {
    checkArr(a.length + rest.length);
    a.unshift(...rest);
    return a.length;
  },
  slice: (a, s, e) => a.slice(nu(s), e === void 0 ? void 0 : nu(e)),
  splice: (a, s, d, ...rest) => a.splice(nu(s), d === void 0 ? a.length - nu(s) : nu(d), ...rest),
  indexOf: (a, x) => a.indexOf(x),
  lastIndexOf: (a, x) => a.lastIndexOf(x),
  includes: (a, x) => a.includes(x),
  join: (a, sep) => a.join(sep === void 0 ? "," : String(sep)),
  concat: (a, ...rest) => {
    const out = a.slice();
    for (const r of rest) Array.isArray(r) ? out.push(...r) : out.push(r);
    checkArr(out.length);
    return out;
  },
  reverse: (a) => a.reverse(),
  fill: (a, v, s, e) => a.fill(v, nu(s), e === void 0 ? void 0 : nu(e)),
  flat: (a, depth) => a.flat(nu(depth, 1)),
  at: (a, i) => a.at(nu(i)),
  map: (a, f) => {
    mustFn(f);
    const out = [];
    for (let i = 0; i < a.length; i++) out.push(callFn(f, [a[i], i, a]));
    checkArr(out.length);
    return out;
  },
  filter: (a, f) => {
    mustFn(f);
    const out = [];
    for (let i = 0; i < a.length; i++) if (callFn(f, [a[i], i, a])) out.push(a[i]);
    return out;
  },
  find: (a, f) => {
    mustFn(f);
    for (let i = 0; i < a.length; i++) if (callFn(f, [a[i], i, a])) return a[i];
    return void 0;
  },
  findIndex: (a, f) => {
    mustFn(f);
    for (let i = 0; i < a.length; i++) if (callFn(f, [a[i], i, a])) return i;
    return -1;
  },
  some: (a, f) => {
    mustFn(f);
    for (let i = 0; i < a.length; i++) if (callFn(f, [a[i], i, a])) return true;
    return false;
  },
  every: (a, f) => {
    mustFn(f);
    for (let i = 0; i < a.length; i++) if (!callFn(f, [a[i], i, a])) return false;
    return true;
  },
  forEach: (a, f) => {
    mustFn(f);
    for (let i = 0; i < a.length; i++) callFn(f, [a[i], i, a]);
    return void 0;
  },
  reduce: (a, f, init) => {
    mustFn(f);
    let acc = init;
    let has = init !== void 0;
    let i = 0;
    for (const x of a) {
      if (!has) {
        acc = x;
        has = true;
        continue;
      }
      acc = callFn(f, [acc, x, i++, a]);
    }
    if (!has) throw new SandboxError("reduce of empty array with no initial value");
    return acc;
  },
  sort: (a, f) => {
    if (f === void 0) {
      a.sort();
      return a;
    }
    mustFn(f);
    return a.sort((x, y) => nu(callFn(f, [x, y])));
  }
};
var STRING_METHODS = {
  toUpperCase: (s) => s.toUpperCase(),
  toLowerCase: (s) => s.toLowerCase(),
  trim: (s) => s.trim(),
  trimStart: (s) => s.trimStart(),
  trimEnd: (s) => s.trimEnd(),
  split: (s, sep) => sep === void 0 ? [s] : s.split(String(sep)),
  includes: (s, x) => s.includes(String(x)),
  startsWith: (s, x) => s.startsWith(String(x)),
  endsWith: (s, x) => s.endsWith(String(x)),
  indexOf: (s, x) => s.indexOf(String(x)),
  lastIndexOf: (s, x) => s.lastIndexOf(String(x)),
  slice: (s, a, b) => s.slice(nu(a), b === void 0 ? void 0 : nu(b)),
  substring: (s, a, b) => s.substring(nu(a), b === void 0 ? void 0 : nu(b)),
  repeat: (s, n) => {
    const out = s.repeat(Math.max(0, Math.min(1e3, nu(n, 0))));
    checkStr(out);
    return out;
  },
  padStart: (s, n, p) => s.padStart(nu(n), p === void 0 ? " " : String(p)),
  padEnd: (s, n, p) => s.padEnd(nu(n), p === void 0 ? " " : String(p)),
  replace: (s, a, b) => s.replace(String(a), String(b)),
  replaceAll: (s, a, b) => s.replaceAll(String(a), String(b)),
  charAt: (s, i) => s.charAt(nu(i)),
  charCodeAt: (s, i) => s.charCodeAt(nu(i)),
  at: (s, i) => s.at(nu(i)),
  concat: (s, ...rest) => {
    const out = s + rest.map(String).join("");
    checkStr(out);
    return out;
  },
  toString: (s) => s
};
var OBJECT_METHODS = {
  hasOwnProperty: (o, k) => Object.prototype.hasOwnProperty.call(o, String(k))
};

export {
  SandboxError,
  runSandbox
};
