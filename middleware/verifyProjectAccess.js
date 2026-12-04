const Project = require('../models/Project');
const mongoose = require('mongoose');

const verifyProjectAccess = async (req, res, next) => {
  const { projectId } = req.params;
  if (!mongoose.Types.ObjectId.isValid(projectId)) {
    return res.status(400).json({ error: 'Invalid project ID format.' });
  }
  const project = await Project.findById(projectId);
  if (!project) {
    return res.status(404).json({ error: 'Project not found.' });
  }

  const adminAccess = req.user.role === 'admin' && ['GET', 'HEAD', 'DELETE'].includes(req.method);
  if (project.userId.toString() !== req.userId.toString() && !adminAccess) {
      return res.status(403).json({ error: 'Access denied: User does not own this project.' });
  }
  req.project = project;
  next(); 
}

module.exports = verifyProjectAccess;
