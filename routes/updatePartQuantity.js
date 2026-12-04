const mongoose = require('mongoose');
const PartLot = require('../models/PartLot');

async function updatePartQuantity(req, res) {
  const { projectId, partLotId } = req.params;
  const projectQuantity = req.body?.projectQuantity;
  if (!Number.isSafeInteger(projectQuantity) || projectQuantity < 0) {
    return res.status(400).json({ error: 'Quantity must be a nonnegative whole number.' });
  }
  if (!mongoose.isObjectIdOrHexString(partLotId)) {
    return res.status(400).json({ error: 'Invalid part lot ID.' });
  }

  try {
    const partLot = await PartLot.findOne({ projectId, _id: partLotId });
    if (!partLot) return res.status(404).json({ error: 'Part lot not found.' });
    if (projectQuantity > partLot.targetQuantity) {
      return res.status(400).json({ error: 'Quantity cannot exceed the target quantity.' });
    }

    const updatedPartLot = await PartLot.findOneAndUpdate(
      { _id: partLot._id, projectId },
      { $set: { projectQuantity } },
      { returnDocument: 'after', runValidators: true }
    );
    if (!updatedPartLot) return res.status(404).json({ error: 'Part lot not found.' });

    const io = req.app.get('io');
    io?.to(String(projectId)).emit('qtyChanged', {
      projectId: projectId,
      partId: partLot._id,
      qty: projectQuantity
    });
    return res.json({ message: 'Part lot updated successfully.', updatedPartLot });
  } catch (error) {
    console.error('Error updating part lot:', error);
    return res.status(500).json({ error: 'Could not save the quantity. Please try again.' });
  }
}

module.exports = updatePartQuantity;
