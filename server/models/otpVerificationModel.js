{/* Database otp schema */}

const { Schema, model } = require('mongoose')

const userOtpVerificationSchema = new Schema({
    userId: {
        type: Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    otp: { type: String, required: true },
    createdAt: { type: Date, default: Date.now },
    expiresAt: {
        type: Date,
        required: true,
        index: { expires: 0 }  // TTL index: auto-delete when expiresAt is reached
    }
});

module.exports = model('userOtpVerification', userOtpVerificationSchema)
