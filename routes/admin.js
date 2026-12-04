const express = require('express');
const Project = require('../models/Project');
const User = require('../models/User');
const verifySession = require('../middleware/verifySession');
const verifyRoles = require('../middleware/verifyRoles');

const router = express.Router();
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
router.use(verifySession, verifyRoles('admin'));

router.get('/projects', async (req, res) => {
  const projects = await Project.find()
    .select('_id userId setId projectName createdAt')
    .sort({ createdAt: -1, _id: -1 }).lean();
  const [owners, userCount] = await Promise.all([
    User.find({ _id: { $in: projects.map(project => project.userId) } })
      .select('_id displayName email').lean(),
    User.countDocuments()
  ]);
  const ownersById = new Map(owners.map(owner => [String(owner._id), owner]));
  res.json({
    userCount,
    projectCount: projects.length,
    projects: projects.map(project => ({
      ...project,
      owner: ownersById.get(String(project.userId)) || null
    }))
  });
});

module.exports = router;
