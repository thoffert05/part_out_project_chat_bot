const Project = require('../models/Project');
const PartLot = require('../models/PartLot');

async function importProject(projectData, setParts) {
  const project = new Project(projectData);
  const partLots = setParts.map(item => new PartLot({
    projectId: project._id,
    partId: item.part.part_num,
    partName: item.part.name,
    colorId: item.color.id,
    colorName: item.color.name,
    targetQuantity: item.quantity,
    projectQuantity: 0
  }));

  // Reject invalid inventory before writing anything, including the project.
  await project.validate();
  for (const lot of partLots) await lot.validate();

  try {
    if (partLots.length > 0) await PartLot.insertMany(partLots);
    // Only expose the project once its complete inventory has been inserted.
    await project.save();
    return project;
  } catch (error) {
    // Also remove partially inserted batches. This works with local standalone MongoDB.
    try {
      await PartLot.deleteMany({ projectId: project._id });
      await Project.deleteOne({ _id: project._id });
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Import failed and its incomplete records could not be removed.');
    }
    throw error;
  }
}

module.exports = importProject;
