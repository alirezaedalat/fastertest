/**
 * Scenario directory scan, registry mutations, and scenario file CRUD.
 * @module server/scenarios/scenarioRegistry
 */

import { existsSync, readFileSync, mkdirSync, readdirSync } from 'fs';
import { join } from 'path';

/**
 * Parse @meta comment block from the first lines of a generated scenario file.
 * @param {string} src
 * @returns {Record<string, string>}
 */
export function parseScenarioMetaFromSource(src) {
  const meta = {};
  for (const line of src.split('\n').slice(0, 20)) {
    const m = line.match(/^\s*\*?\s*@(\w+):\s*(.+)/);
    if (m) {
      meta[m[1].trim()] = m[2].trim();
    }
  }
  return meta;
}

/**
 * Build a registry entry from parsed @meta (used after disk scan).
 * @param {string} testId
 * @param {Record<string, string>} meta
 * @param {string} file
 */
export function scenarioEntryFromMeta(testId, meta, file) {
  const metaMode = String(meta.mode || '')
    .replace(/['"]/g, '')
    .trim()
    .toLowerCase();
  const inferredMode =
    metaMode || (/curl|chain/i.test(String(meta.name || '')) ? 'curl' : 'scenario');
  return {
    name: meta.name || testId,
    file,
    description: meta.description || '',
    team: meta.team || '',
    mode: inferredMode === 'curl' ? 'curl' : 'scenario',
    defaultVUs: parseInt(meta.vus || '10', 10),
    defaultDuration: meta.duration || '5m',
  };
}

/**
 * Scan scenarios directory and register .js files not already in the map.
 * @param {Record<string, object>} scenariosMap
 * @param {string} testsDir
 * @param {{ info?: (obj: object, msg: string) => void }} [log]
 */
export function scanScenariosDir(scenariosMap, testsDir, log = {}) {
  if (!existsSync(testsDir)) {
    return;
  }

  let files;
  try {
    files = readdirSync(testsDir).filter((f) => f.endsWith('.js'));
  } catch {
    return;
  }

  for (const file of files) {
    const testId = file.replace(/\.js$/, '');
    if (scenariosMap[testId]) {
      continue;
    }

    try {
      const src = readFileSync(join(testsDir, file), 'utf8');
      const meta = parseScenarioMetaFromSource(src);
      scenariosMap[testId] = scenarioEntryFromMeta(testId, meta, file);
      log.info?.(
        { event: 'scenario_registered', testId, team: meta.team || 'none' },
        'scenario_registered'
      );
    } catch {
      // skip unreadable files
    }
  }
}

/**
 * @param {string} testName
 * @throws {Error}
 */
export function assertSafeTestName(testName) {
  const safeName = testName.replace(/[^a-zA-Z0-9_-]/g, '_');
  if (safeName !== testName) {
    throw new Error('Test name may only contain letters, numbers, hyphens, and underscores.');
  }
}

/**
 * @param {string} testsDir
 */
export function ensureScenariosDir(testsDir) {
  if (!existsSync(testsDir)) {
    mkdirSync(testsDir, { recursive: true });
  }
}

/**
 * @param {string} testsDir
 * @param {string} testName
 * @returns {string} absolute path to scenario file
 */
export function scenarioFilePath(testsDir, testName) {
  return join(testsDir, `${testName}.js`);
}

/**
 * @param {Record<string, object>} scenariosMap
 * @param {string} testId
 * @param {object} entry
 */
export function registerScenario(scenariosMap, testId, entry) {
  scenariosMap[testId] = entry;
}

/**
 * @param {Record<string, object>} scenariosMap
 * @param {string} testId
 */
export function unregisterScenario(scenariosMap, testId) {
  delete scenariosMap[testId];
}

/**
 * Write a new scenario file (fails if file already exists).
 * @param {string} testsDir
 * @param {string} testName
 * @param {string} content
 */
export async function writeNewScenarioFile(testsDir, testName, content) {
  const { writeFile } = await import('fs/promises');
  assertSafeTestName(testName);
  ensureScenariosDir(testsDir);
  const testFile = scenarioFilePath(testsDir, testName);
  if (existsSync(testFile)) {
    throw new Error(`Test "${testName}" already exists. Please choose a different name.`);
  }
  await writeFile(testFile, content, 'utf8');
  return testFile;
}

/**
 * Delete scenario file from disk.
 * @param {string} testFile
 */
export async function unlinkScenarioFile(testFile) {
  const { unlink } = await import('fs/promises');
  try {
    await unlink(testFile);
  } catch (error) {
    throw new Error(`Failed to delete test file: ${error.message}`);
  }
}

/**
 * Remove a scenario from the registry and delete its file.
 * @param {Record<string, object>} scenariosMap
 * @param {string} testsDir
 * @param {string} testId
 */
export async function deleteScenario(scenariosMap, testsDir, testId) {
  const test = scenariosMap[testId];
  if (!test) {
    throw new Error(`Test "${testId}" not found`);
  }

  const testFile = join(testsDir, test.file);
  if (!existsSync(testFile)) {
    throw new Error(`Test file not found: ${test.file}`);
  }

  await unlinkScenarioFile(testFile);
  unregisterScenario(scenariosMap, testId);

  return { testId, testFile };
}
