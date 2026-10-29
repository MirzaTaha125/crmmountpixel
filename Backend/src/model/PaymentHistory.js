import mongoose from 'mongoose';

const paymentHistorySchema = new mongoose.Schema({
  clientId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Client',
    required: true
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  amount: {
    type: Number,
    required: true,
    min: 0
  },
  taxFee: {
    type: Number,
    default: 0,
    min: 0
  },
  currency: {
    type: String,
    default: 'PKR',
    trim: true
  },
  paymentMethod: {
    type: String,
    required: true,
    enum: ['Credit Card', 'Stripe', 'Bank Transfer', 'PayPal', 'Zelle', 'Cash', 'Check', 'Cheque', 'Wire', 'Online', 'Taptap', 'Cashapp', 'Other'],
    trim: true
  },
  paymentDate: {
    type: Date,
    required: true,
    default: Date.now
  },
  description: {
    type: String,
    required: true,
    trim: true
  },
  status: {
    type: String,
    enum: ['Pending', 'Completed', 'Failed', 'Refunded', 'Dispute'],
    default: 'Completed'
  },
  transactionId: {
    type: String,
    trim: true
  },
  notes: {
    type: String,
    trim: true
  },
  invoiceNumber: {
    type: String,
    trim: true
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project'
  },
  brand: {
    type: String,
    trim: true,
    default: ''
  },
  // Raised through a Stripe account that belongs to somebody else. The money
  // never reaches us, so it is kept out of accounting runs and reports — while
  // the row itself stays, because the person who raised it still needs to see
  // their own invoice as paid.
  isExternal: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Indexes for efficient queries
paymentHistorySchema.index({ clientId: 1, paymentDate: -1 });
paymentHistorySchema.index({ userId: 1, paymentDate: -1 });
paymentHistorySchema.index({ status: 1 });
paymentHistorySchema.index({ isExternal: 1, paymentDate: -1 });

const PaymentHistory = mongoose.model('PaymentHistory', paymentHistorySchema);
export default PaymentHistory;