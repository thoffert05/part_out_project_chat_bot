const { test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Project = require('../models/Project');
const PartLot = require('../models/PartLot');
const importProject = require('../services/importProject');

const projectData = { userId: new mongoose.Types.ObjectId(), setId: '1-1' };
const inventory = [
  { element_id: null, part: { part_num: '3001', name: 'Brick' }, color: { id: 0, name: 'Black' }, quantity: 2 },
  { element_id: null, part: { part_num: '3001', name: 'Brick' }, color: { id: 4, name: 'Red' }, quantity: 3 },
  { element_id: '300101', part: { part_num: '3001', name: 'Brick' }, color: { id: 15, name: 'White' }, quantity: 1 }
];

test('imports all parts (ignoring element IDs) and validates before writing', async t => {
  const projects = [];
  const lots = [];
  t.mock.method(Project.prototype, 'save', async function () { projects.push(this); return this; });
  t.mock.method(PartLot, 'insertMany', async records => { lots.push(...records); return records; });

  const project = await importProject(projectData, inventory);
  assert.equal(projects.length, 1);
  assert.equal(lots.length, 3);
  assert.deepEqual(lots.map(lot => lot.elementId), [undefined, undefined, undefined]);
  assert.deepEqual(lots.map(lot => [lot.partId, lot.colorId, lot.targetQuantity]), [
    ['3001', 0, 2], ['3001', 4, 3], ['3001', 15, 1]
  ]);
  assert.equal(new Set(lots.map(lot => String(lot._id))).size, 3);
  assert.ok(lots.every(lot => lot.projectId.equals(project._id) && lot.projectQuantity === 0));

  await assert.rejects(importProject(projectData, [{ ...inventory[0], quantity: undefined }]), /targetQuantity/);
  assert.equal(projects.length, 1);
  assert.equal(lots.length, 3);
});

test('failed inventory or project writes remove only that import, including partial batches', async t => {
  const existingProjectId = new mongoose.Types.ObjectId();
  const projects = [{ _id: existingProjectId }];
  const lots = [{ projectId: existingProjectId }];
  let failInventory = true;
  t.mock.method(PartLot, 'insertMany', async records => {
    lots.push(records[0]);
    if (failInventory) throw new Error('Inventory write failed');
    lots.push(...records.slice(1));
    return records;
  });
  t.mock.method(Project.prototype, 'save', async function () {
    projects.push(this);
    throw new Error('Project write failed');
  });
  t.mock.method(PartLot, 'deleteMany', async filter => {
    for (let i = lots.length - 1; i >= 0; i--) {
      if (lots[i].projectId.equals(filter.projectId)) lots.splice(i, 1);
    }
  });
  t.mock.method(Project, 'deleteOne', async filter => {
    const index = projects.findIndex(project => project._id.equals(filter._id));
    if (index !== -1) projects.splice(index, 1);
  });
  for (const message of [/Inventory write failed/, /Project write failed/]) {
    await assert.rejects(importProject(projectData, inventory), message);
    assert.deepEqual(projects, [{ _id: existingProjectId }]);
    assert.deepEqual(lots, [{ projectId: existingProjectId }]);
    failInventory = false;
  }
});
