import { createRequire } from 'node:module';

// CommonJS loading skips ESM named-export lexing of the multi-megabyte compiler bundle.
const ts = createRequire(import.meta.url)('typescript');

// Ajv keeps schema literals for enum diagnostics and property membership.
// Retain the observed values and keys without embedding unrelated branches.
function schemaEdits(parsed) {
  const definitions = new Map();
  const membership = new Set();
  for (const statement of parsed.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!ts.isIdentifier(declaration.name) || !declaration.initializer) continue;
      const name = declaration.name.text;
      if (/^schema\d+$/.test(name)) {
        if (!(statement.declarationList.flags & ts.NodeFlags.Const))
          throw new Error('Generated schema literals must be constant.');
        definitions.set(name, {
          node: declaration.initializer,
          value: JSON.parse(declaration.initializer.getText(parsed)),
          paths: { children: new Map(), value: false, keys: false },
        });
      }
      if (
        statement.declarationList.flags & ts.NodeFlags.Const &&
        declaration.initializer.getText(parsed) === 'Object.prototype.hasOwnProperty'
      )
        membership.add(name);
    }
  }
  const visit = (node) => {
    if (
      ts.isIdentifier(node) &&
      definitions.has(node.text) &&
      !(ts.isVariableDeclaration(node.parent) && node.parent.name === node) &&
      !(ts.isPropertyAccessExpression(node.parent) && node.parent.name === node)
    ) {
      let expression = node;
      let retained = definitions.get(node.text).paths;
      while (
        ts.isPropertyAccessExpression(expression.parent) &&
        expression.parent.expression === expression
      ) {
        expression = expression.parent;
        const key = expression.name.text;
        if (!retained.children.has(key))
          retained.children.set(key, { children: new Map(), value: false, keys: false });
        retained = retained.children.get(key);
      }
      const parent = expression.parent;
      const keys =
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'properties' &&
        ts.isCallExpression(parent) &&
        parent.arguments.length === 2 &&
        parent.arguments[0] === expression &&
        ts.isPropertyAccessExpression(parent.expression) &&
        parent.expression.name.text === 'call' &&
        ts.isIdentifier(parent.expression.expression) &&
        membership.has(parent.expression.expression.text);
      const allowedValues =
        ts.isPropertyAccessExpression(expression) &&
        expression.name.text === 'enum' &&
        parent.initializer === expression &&
        ((ts.isPropertyAssignment(parent) && parent.name.getText(parsed) === 'allowedValues') ||
          (ts.isVariableDeclaration(parent) &&
            ts.isIdentifier(parent.name) &&
            /^vSchema\d+$/.test(parent.name.text) &&
            parent.parent.flags & ts.NodeFlags.Const));
      if (!keys && !allowedValues)
        throw new Error(
          `Unfamiliar generated schema access requires review: ${expression.getText(parsed)}.`,
        );
      retained[keys ? 'keys' : 'value'] = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(parsed);
  const prune = (value, retained) => {
    if (retained.value) return value;
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Unfamiliar generated schema access requires review.');
    const result = Object.create(null);
    if (retained.keys) for (const key of Object.keys(value)) result[key] = null;
    for (const [key, child] of retained.children) {
      if (!Object.hasOwn(value, key))
        throw new Error('Unfamiliar generated schema property requires review.');
      result[key] = prune(value[key], child);
    }
    return result;
  };
  return [...definitions.values()].map(({ node, value, paths }) => ({
    start: node.getStart(parsed),
    end: node.getEnd(),
    text: JSON.stringify(prune(value, paths)),
  }));
}

// Ajv emits some constant messages as several concatenated string literals.
function literalMessage(value) {
  return (
    ts.isStringLiteral(value) ||
    (ts.isBinaryExpression(value) &&
      value.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      literalMessage(value.left) &&
      literalMessage(value.right))
  );
}

// Only literal, flat params can be copied from a shared template. In particular
// enum arrays, missing property names and input-dependent messages stay local.
function literalParameter(field) {
  if (
    !ts.isPropertyAssignment(field) ||
    !ts.isIdentifier(field.name) ||
    field.name.text === '__proto__'
  )
    return false;
  const value = field.initializer;
  return (
    ts.isStringLiteral(value) ||
    ts.isNumericLiteral(value) ||
    (ts.isPrefixUnaryExpression(value) &&
      value.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(value.operand))
  );
}

function intern(table, value) {
  if (!table.has(value)) table.set(value, table.size);
  return table.get(value);
}

// Only combine a single diagnostic assignment and its immediate false return.
// Temporary failures in anyOf branches can still be followed by success.
function rejectionBlock(issue, validator, parsed) {
  const array = issue.parent;
  if (!ts.isArrayLiteralExpression(array) || array.elements.length !== 1) return;
  const assignment = array.parent;
  if (
    !ts.isBinaryExpression(assignment) ||
    assignment.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
    assignment.right !== array ||
    assignment.left.getText(parsed) !== validator + '.errors' ||
    !ts.isExpressionStatement(assignment.parent)
  )
    return;
  const block = assignment.parent.parent;
  if (!ts.isBlock(block)) return;
  const { statements } = block;
  // Ajv can emit an unreachable break after returning from a property loop.
  if (statements.length !== 2 && !(statements.length === 3 && ts.isBreakStatement(statements[2])))
    return;
  const [write, result] = statements;
  if (
    write === assignment.parent &&
    ts.isReturnStatement(result) &&
    result.expression?.kind === ts.SyntaxKind.FalseKeyword
  )
    return block;
}

// Ajv passes the full parent and root through each local reference. Our
// static schemas depend only on data and the diagnostic path. Recognize
// direct validators and Ajv's constant wrappers for recursive references.
function validatorTargets(parsed, functions) {
  const targets = new Set(functions.map((node) => node.name.text));
  for (const statement of parsed.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    const match = /^const (wrapper\d+) = \{validate: (validate\d+)\};?$/.exec(
      statement.getText(parsed),
    );
    if (match && targets.has(match[2])) targets.add(match[1] + '.validate');
  }
  return targets;
}

function forwardedPath(call, targets, parsed) {
  const context = call.arguments[1];
  if (
    call.arguments.length !== 2 ||
    !ts.isObjectLiteralExpression(context) ||
    context.properties.length !== 4 ||
    !targets.has(call.expression.getText(parsed))
  )
    return;
  const [path, parent, key, root] = context.properties;
  if (
    ts.isPropertyAssignment(path) &&
    path.name.getText(parsed) === 'instancePath' &&
    /^parentData:data\d*$/.test(parent.getText(parsed)) &&
    ts.isPropertyAssignment(key) &&
    key.name.getText(parsed) === 'parentDataProperty' &&
    (ts.isStringLiteral(key.initializer) ||
      /^(?:i|key)\d+$/.test(key.initializer.getText(parsed))) &&
    ts.isShorthandPropertyAssignment(root) &&
    root.getText(parsed) === 'rootData'
  )
    return path;
}

// A local validator can take the path directly if every use is a known
// validation call or an access to its errors. Exports, recursive wrappers
// and validators passed as values keep the object argument.
function directPathValidators(parsed, functions, targets) {
  const local = new Set(
    functions
      .filter((node) => !node.modifiers && node.parameters.length === 2)
      .map((node) => node.name.text),
  );
  for (const statement of parsed.statements) {
    const internal = functions.includes(statement);
    function inspect(node) {
      if (!ts.isIdentifier(node)) {
        ts.forEachChild(node, inspect);
        return;
      }
      if (!local.has(node.text)) return;
      const parent = node.parent;
      if (ts.isFunctionDeclaration(parent) && parent.name === node) return;
      if (
        ts.isPropertyAccessExpression(parent) &&
        parent.expression === node &&
        parent.name.text === 'errors'
      )
        return;
      if (
        internal &&
        ts.isCallExpression(parent) &&
        parent.expression === node &&
        forwardedPath(parent, targets, parsed)
      )
        return;
      local.delete(node.text);
    }
    inspect(statement);
  }
  return local;
}

/** Prune standalone Ajv schemas and add success reuse in one parse. Reject
 * unfamiliar or context-sensitive code before emitting any changes. */
export function ownedValidatorSource(source) {
  const parsed = ts.createSourceFile(
    'validator.js',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  if (parsed.parseDiagnostics.length)
    throw new Error('Generated schema validator has syntax errors.');
  const edits = schemaEdits(parsed);
  const fields = ['instancePath', 'schemaPath', 'keyword', 'params', 'message'];
  const paths = new Map();
  const issues = new Map();
  const functions = parsed.statements.filter(
    (node) => ts.isFunctionDeclaration(node) && /^validate\d+$/.test(node.name?.text ?? ''),
  );
  const targets = validatorTargets(parsed, functions);
  const local = directPathValidators(parsed, functions, targets);
  for (const node of functions) {
    const name = node.name.text;
    const context = node.parameters[1];
    if (
      !node.body ||
      node.parameters[0]?.getText(parsed) !== 'data' ||
      node.parameters.length > 2 ||
      (context &&
        context.getText(parsed) !==
          '{instancePath="", parentData, parentDataProperty, rootData=data}={}')
    )
      throw new Error(`Unsupported generated validator parameters: ${name}.`);
    if (context)
      edits.push({
        start: context.getStart(parsed),
        end: context.end,
        text: local.has(name) ? 'instancePath=""' : '{instancePath=""}={}',
      });
    const successfulReturns = [];
    const visit = (child) => {
      if (child !== node.body && ts.isFunctionLike(child))
        throw new Error(`Nested generated validator code requires review: ${name}.`);
      if (ts.isCallExpression(child)) {
        const path = forwardedPath(child, targets, parsed);
        if (path) {
          // Keep the original argument and path expressions, including
          // escaped keys. No other use of the removed bindings is allowed.
          visit(child.expression);
          visit(child.arguments[0]);
          visit(path);
          if (ts.isIdentifier(child.expression) && local.has(child.expression.text)) {
            edits.push({
              start: child.arguments[1].getStart(parsed),
              end: path.initializer.getStart(parsed),
              text: '',
            });
            edits.push({ start: path.end, end: child.arguments[1].end, text: '' });
          } else {
            edits.push({ start: path.end, end: child.arguments[1].end - 1, text: '' });
          }
          return;
        }
      }
      if (
        ts.isThis(child) ||
        (ts.isIdentifier(child) &&
          ['arguments', 'rootData', 'parentData', 'parentDataProperty'].includes(child.text))
      )
        throw new Error(`Context-sensitive generated validation requires review: ${name}.`);
      // Share literal diagnostics across both roots. Preserve the full schema
      // path, the order of dynamic expressions and fresh params on every error.
      if (
        ts.isObjectLiteralExpression(child) &&
        child.properties.length === fields.length &&
        child.properties.every(
          (field, i) =>
            (ts.isPropertyAssignment(field) ||
              (i === 0 &&
                ts.isShorthandPropertyAssignment(field) &&
                !field.objectAssignmentInitializer)) &&
            ts.isIdentifier(field.name) &&
            field.name.text === fields[i],
        )
      ) {
        const values = child.properties.map((field) =>
          ts.isShorthandPropertyAssignment(field) ? field.name : field.initializer,
        );
        const [, path, keyword, params, message] = values;
        const args = values.map((value) => value.getText(parsed));
        const rejection = rejectionBlock(child, name, parsed);
        if (
          ts.isStringLiteral(path) &&
          ts.isStringLiteral(keyword) &&
          path.text.endsWith('/' + keyword.text)
        ) {
          const fixedMessage = literalMessage(message);
          const fixedParams =
            fixedMessage &&
            ts.isObjectLiteralExpression(params) &&
            params.properties.every(literalParameter);
          // A valid nested list can fail the string branch of anyOf at
          // every level. Keep these short-lived type errors inline.
          if (!rejection && fixedParams && keyword.text === 'type') {
            ts.forEachChild(child, visit);
            return;
          }
          const prefix = intern(paths, path.text.slice(0, -keyword.text.length - 1));
          const issue = intern(
            issues,
            `[${args[2]},${fixedParams ? args[3] : 'null'},${fixedMessage ? args[4] : 'null'}]`,
          );
          // Keep the original evaluation order for all dynamic arguments.
          const call = [args[0], prefix, issue];
          if (!fixedParams) call.push(args[3]);
          if (!fixedMessage) call.push(args[4]);
          const target = rejection ?? child;
          edits.push({
            start: target.getStart(parsed),
            end: target.getEnd(),
            text: rejection
              ? `{return __openpeReject(${name},${call.join(',')});}`
              : `__openpeDiagnostic(${call.join(',')})`,
          });
        } else {
          edits.push({
            start: child.getStart(parsed),
            end: child.getEnd(),
            text: `__openpeIssue(${args.join(',')})`,
          });
        }
      }
      if (
        ts.isReturnStatement(child) &&
        child.expression &&
        ts.isBinaryExpression(child.expression) &&
        child.expression.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        child.expression.left.getText(parsed) === 'errors' &&
        child.expression.right.getText(parsed) === '0'
      )
        successfulReturns.push(child.expression);
      ts.forEachChild(child, visit);
    };
    visit(node.body);
    if (successfulReturns.length !== 1)
      throw new Error(`Unsupported generated success return: ${name}.`);
    const expression = successfulReturns[0];
    const start = node.body.getStart(parsed) + 1;
    edits.push({
      start,
      end: start,
      text: `if(__openpeWasValidatedOwned(${name},data)){${name}.errors=null;return true;}`,
    });
    edits.push({
      start: expression.getStart(parsed),
      end: expression.getEnd(),
      text: `__openpeRememberValidatedOwned(${name},data,errors===0)`,
    });
  }
  if (!functions.length) throw new Error('No generated schema validators were found.');
  const output = [
    'import {wasValidatedOwned as __openpeWasValidatedOwned,rememberValidatedOwned as __openpeRememberValidatedOwned} from "./ownership.mjs";\n',
    `function __openpeIssue(${fields}){return {${fields}}}\n`,
    `const __openpePaths=${JSON.stringify([...paths.keys()])},__openpeIssues=[${[...issues.keys()]}];\n`,
    `function __openpeDiagnostic(instancePath,prefix,index,params,message){
      const [keyword,base,text]=__openpeIssues[index];
      return __openpeIssue(instancePath,__openpePaths[prefix]+"/"+keyword,keyword,base?{...base}:params,text??message);
    }
    function __openpeReject(validator,instancePath,prefix,index,params,message){
      validator.errors=[__openpeDiagnostic(instancePath,prefix,index,params,message)];
      return false;
    }\n`,
  ];
  let offset = 0;
  for (const { start, end, text } of edits.sort((a, b) => a.start - b.start)) {
    if (start < offset) throw new Error('Overlapping generated validator edits.');
    output.push(source.slice(offset, start), text);
    offset = end;
  }
  output.push(source.slice(offset));
  return output.join('');
}
