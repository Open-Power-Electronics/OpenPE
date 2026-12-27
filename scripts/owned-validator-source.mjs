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
  if (!ts.isBlock(block) || block.statements.length !== 2) return;
  const [write, result] = block.statements;
  if (
    write === assignment.parent &&
    ts.isReturnStatement(result) &&
    result.expression?.kind === ts.SyntaxKind.FalseKeyword
  )
    return block;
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
  let validators = 0;
  for (const node of parsed.statements) {
    if (!ts.isFunctionDeclaration(node) || !/^validate\d+$/.test(node.name?.text ?? '')) continue;
    const name = node.name.text;
    if (!node.body || node.parameters[0]?.name.getText(parsed) !== 'data')
      throw new Error(`Unsupported generated validator parameters: ${name}.`);
    const successfulReturns = [];
    const visit = (child) => {
      if (child !== node.body && ts.isFunctionLike(child))
        throw new Error(`Nested generated validator code requires review: ${name}.`);
      if (
        ts.isIdentifier(child) &&
        ['rootData', 'parentData', 'parentDataProperty'].includes(child.text) &&
        !ts.isShorthandPropertyAssignment(child.parent) &&
        !ts.isPropertyAssignment(child.parent)
      )
        throw new Error(`Context-sensitive generated validation requires review: ${name}.`);
      if (ts.isThis(child))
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
          rejection &&
          ts.isStringLiteral(path) &&
          ts.isStringLiteral(keyword) &&
          path.text.endsWith('/' + keyword.text) &&
          ts.isObjectLiteralExpression(params) &&
          params.properties.every(literalParameter) &&
          ts.isStringLiteral(message)
        ) {
          const prefix = intern(paths, path.text.slice(0, -keyword.text.length - 1));
          const issue = intern(issues, `[${args.slice(2).join(',')}]`);
          edits.push({
            start: rejection.getStart(parsed),
            end: rejection.getEnd(),
            text: `{return __openpeReject(${name},${args[0]},${prefix},${issue});}`,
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
    validators++;
  }
  if (!validators) throw new Error('No generated schema validators were found.');
  const output = [
    'import {wasValidatedOwned as __openpeWasValidatedOwned,rememberValidatedOwned as __openpeRememberValidatedOwned} from "./immutable-project-ownership.mjs";\n',
    `function __openpeIssue(${fields}){return {${fields}}}\n`,
    `const __openpePaths=${JSON.stringify([...paths.keys()])},__openpeIssues=[${[...issues.keys()]}];\n`,
    `function __openpeReject(validator,instancePath,prefix,index){
      const [keyword,params,message]=__openpeIssues[index];
      validator.errors=[__openpeIssue(instancePath,__openpePaths[prefix]+"/"+keyword,keyword,{...params},message)];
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
