const Project = require('../models/Project');
const PartLot = require('../models/PartLot');

// Authentication, CSRF and owner/admin access are checked before this handler.
async function deleteProject(req, res) {
  try {
    const deletedProject = await Project.findByIdAndDelete(req.params.projectId);
    if (!deletedProject) {
      return res.status(404).json({ error: 'Project not found.' });
    }
    await PartLot.deleteMany({ projectId: req.params.projectId });
    return res.status(200).json({
      message: 'Project deleted successfully.',
      deletedProject
    });
  } catch (error) {
    console.error('Error deleting project:', error);
    return res.status(500).json({ error: 'Could not delete project. Please try again.' });
  }
}

module.exports = deleteProject;
