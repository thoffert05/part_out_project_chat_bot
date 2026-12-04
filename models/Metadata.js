const mongoose = require('mongoose');

const MetaDataSchema = new mongoose.Schema({
    setID: {
        type: String,
        required: true,
        unique: true,
        index: true
    },
    number: {
        type: String,
        required: true
    },
    numberVariant: Number,
    name: String,

    // Store the complete Brickset response
    setdata: {
        type: mongoose.Schema.Types.Mixed,
    },
    setParts: {
        type: [mongoose.Schema.Types.Mixed],
    },
    // When the information was cached
    cachedAt: {
        type: Date,
        default: Date.now
    }
});

module.exports = mongoose.model('Metadata', MetaDataSchema);