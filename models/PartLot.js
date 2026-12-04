const mongoose = require('mongoose');

const partLotSchema = new mongoose.Schema({
  projectId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'PartOut', 
    required: true 
  },
  partId: {
    type: String,
    required: true
  },
  partName: {
    type: String,
    required: true
  },
  colorId: {
    type: Number,
    required: true
  },
  colorName: {
    type: String,
    required: true
  },
  targetQuantity: {
    type: Number,
    required: true
  },
  projectQuantity: { 
    type: Number, 
    required: true, 
    min: 0 
  }
}, { timestamps: true });

const PartLot = mongoose.model('PartLot', partLotSchema);
module.exports = PartLot;
