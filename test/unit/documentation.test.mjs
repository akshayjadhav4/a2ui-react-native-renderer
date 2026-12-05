import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

const repositoryRoot = process.cwd();

test("documents every package-root export", () => {
  const indexPath = path.join(repositoryRoot, "src/v1.ts");
  const source = ts.createSourceFile(
    indexPath,
    readFileSync(indexPath, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const exports = source.statements.flatMap((statement) => {
    if (
      !ts.isExportDeclaration(statement) ||
      statement.exportClause === undefined ||
      !ts.isNamedExports(statement.exportClause)
    ) {
      return [];
    }

    return statement.exportClause.elements.map((element) => element.name.text);
  });
  const api = readFileSync(path.join(repositoryRoot, "docs/api.md"), "utf8");
  const missing = exports.filter((name) => !api.includes(`\`${name}\``));

  assert.ok(exports.length > 0);
  assert.deepEqual(missing, []);
});

test("keeps README documentation links and limitations valid", () => {
  const readme = readFileSync(path.join(repositoryRoot, "README.md"), "utf8");
  const links = Array.from(
    readme.matchAll(/\]\((\.\/[^)]+)\)/g),
    (match) => match[1],
  );

  assert.ok(links.length > 0);
  for (const link of links) {
    assert.equal(
      existsSync(path.resolve(repositoryRoot, link.split("#")[0])),
      true,
      `Missing README document ${link}`,
    );
  }

  for (const version of ['"1.0"', '"v0.9"', '"v0.9.1"']) {
    assert.ok(
      readme.includes(`\`${version}\``),
      `Missing wire version ${version}`,
    );
  }
  for (const entry of [
    "a2ui-react-native-renderer/v1",
    "a2ui-react-native-renderer/v0_9",
  ]) {
    assert.ok(readme.includes(entry), `Missing protocol entry ${entry}`);
  }
  assert.match(
    readme,
    /all three versions support progressive component updates/i,
  );
  assert.match(readme, /renderPending/);
  assert.match(readme, /No Basic Catalog .* is bundled/);
  assert.match(
    readme,
    /Your app supplies the components, styling, transport and agent integration/,
  );
});

test("documents the separate catalog schema export workflow", () => {
  const readme = readFileSync(path.join(repositoryRoot, "README.md"), "utf8");
  const api = readFileSync(path.join(repositoryRoot, "docs/api.md"), "utf8");
  const catalogs = readFileSync(
    path.join(repositoryRoot, "docs/catalogs.md"),
    "utf8",
  );
  const changelog = readFileSync(
    path.join(repositoryRoot, "CHANGELOG.md"),
    "utf8",
  );
  for (const document of [readme, api, catalogs, changelog]) {
    assert.match(document, /a2ui-react-native-renderer\/catalog-schema/);
    assert.match(document, /exportA2UICatalogSchema/);
  }
  assert.match(catalogs, /Unsupported catalog schema at/);
  assert.match(catalogs, /returnType/);
  assert.match(catalogs, /catalog ID/i);
});
