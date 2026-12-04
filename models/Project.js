const mongoose = require('mongoose');

const projectSchema = new mongoose.Schema({
  userId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'User', 
    required: true 
  },
  setId: { 
    type: String, 
    required: true 
  },
  projectName: {
    type: String,
    default: 'New Project',
    required: true
  }
}, { timestamps: true });

const Project = mongoose.model('Project', projectSchema);
module.exports = Project;