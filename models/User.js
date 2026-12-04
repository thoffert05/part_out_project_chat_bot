const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  googleId: {
    type: String,
    required: true,
    unique: true,
    sparse: true
  },
  displayName: { type: String, required: true, trim: true },
  email: { type: String, trim: true, default: '' },
  // Retain the existing unique username index; Google accounts get google_<sub>.
  username: { 
    type: String, 
    required: true, 
    unique: true, 
    trim: true 
  },
  role: {
    type: String,
    enum: ['user', 'admin'],
    default: 'user', 
    required: true 
  },
}, { timestamps: true });

const User = mongoose.model('User', userSchema);
module.exports = User;
