import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { combinedFailure, withScratch } from './scratch.mjs';

function owned(path, identity) {
  const current = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  return current?.isFile() && current.dev === identity.dev && current.ino === identity.ino;
}

// Only unlink a partial write after our own exclusive create and identity check.
export function writeNew(path, evidence, destination, write = writeFileSync) {
  const data = typeof evidence === 'string' ? evidence : JSON.stringify(evidence, null, 2);
  const fd = openSync(path, 'wx');
  let identity;
  try {
    try {
      identity = fstatSync(fd, { bigint: true });
      write(fd, data);
    } finally {
      closeSync(fd);
    }
    if (!owned(path, identity)) throw Error('Evidence identity changed');
    if (destination) renameSync(path, destination);
    return identity;
  } catch (error) {
    try {
      if (identity && owned(path, identity)) unlinkSync(path);
    } catch (cleanup) {
      throw combinedFailure(error, cleanup);
    }
    throw error;
  }
}

export function replaceReport(path, evidence) {
  writeNew(path + '.' + randomUUID() + '.tmp', evidence, path);
}

export function errorNames(error) {
  if (error instanceof AggregateError) return error.errors.flatMap(errorNames);
  if (error instanceof assert.AssertionError) return ['AssertionError'];
  if (error instanceof TypeError) return ['TypeError'];
  return ['Error'];
}

// Persist the check before disposal. A crash or failed final write leaves an explicit pending report.
export async function withBatchReport(parent, check, idle, snapshot, keep) {
  let report, identity, evidence, checkError;
  function saveEvidence(root, error) {
    report = root + '.json';
    checkError = error;
    evidence = snapshot();
    identity = writeNew(report, { ...evidence, cleanup: 'pending', errors: error ? errorNames(error) : [] });
  }
  function finish(cleanup, errors) {
    if (!owned(report, identity)) throw Error('Batch report identity changed');
    replaceReport(report, { ...evidence, cleanup, errors });
  }
  const success = keep ? 'kept' : 'removed';
  try {
    await withScratch(parent, 'library-batch', check, idle, { keep, saveEvidence });
  } catch (error) {
    if (identity) {
      try {
        finish(error === checkError ? success : 'failed', errorNames(error));
      } catch (failure) {
        throw combinedFailure(error, failure);
      }
    }
    throw error;
  }
  finish(success, []);
}
