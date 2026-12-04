const mongoose = require('mongoose');
const PartLot = require('./models/PartLot');
const Project = require('./models/Project');
const User = require('./models/User');
const Metadata = require('./models/Metadata');


// Connect to MongoDB (no legacy options needed)
mongoose.connect('mongodb://localhost:27017/partOutDB')
    .then(() => console.log('Connected to MongoDB'))
    .catch(err => console.error('Connection failed:', err));

const resetSchema = async () => {
    try {
        await PartLot.deleteMany();
        await Project.deleteMany();
        await User.deleteMany();
        await Message.deleteMany();
        await Metadata.deleteMany();
        console.log('Schema reset successful.');
    } catch (err) {
        console.error('Error resetting schema:', err);
    } finally {
        mongoose.connection.close();
    }
};

resetSchema();