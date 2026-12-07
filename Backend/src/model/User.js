import mongoose from "mongoose";



const userSchema = new mongoose.Schema({
    First_Name:{
        type:String,
        required:true,
    },
    Last_Name:{
        type:String,
        required:true,
    },
    Email:{
        type:String,
        required:true,
    },
    Password:{
        type:String,
        required:true,
    },
    Confirm_Password:{
        type:String,
        required:true,
    },
    Role:{
        type:String,
    },
    roleId:{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Role'
    },
    // Which Stripe account this person's invoices and payment links are raised
    // through. Several people can share one account; each still only sees what
    // they raised. Unset means the key in .env, which is how everyone worked
    // before payment accounts existed.
    stripeAccountId:{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'StripeAccount',
        default: null
    },
    // An affiliated account: somebody outside the team who raises payment links
    // on a Stripe account we hold the key for. They get one screen and nothing
    // else, and their Role is set for them rather than chosen.
    isAffiliate:{
        type: Boolean,
        default: false
    },
    // An inactive account cannot sign in, and any session it already has stops
    // working on its next request. Nothing is deleted, so it can be switched
    // back on. Older records have no value here — they count as active, so
    // always test `isActive === false`, never `!isActive`.
    isActive:{
        type: Boolean,
        default: true
    },
    deactivatedAt:{
        type: Date,
        default: null
    },
    deactivatedBy:{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    // The percentage of what they collect that is ours. Snapshotted onto each
    // link at creation, so changing it later never rewrites past earnings.
    commissionPercent:{
        type: Number,
        default: 0,
        min: 0,
        max: 100
    },
    workEmail: {
        type: String,
        trim: true,
        lowercase: true,
        default: '',
        validate: {
            validator: function(v) {
                return !v || /^\S+@\S+\.\S+$/.test(v);
            },
            message: 'Please enter a valid email address'
        }
    },
    workEmailName: {
        type: String,
        trim: true,
        default: '',
        maxlength: 100
    },
    workPassword: {
        type: String,
        default: '',
        select: false // Don't return in queries by default
    },
    twoFactorEnabled: {
        type: Boolean,
        default: false
    },
    twoFactorSecret: {
        type: String,
        select: false, // Don't return in queries by default
        default: null
    },
    twoFactorBackupCodes: [{
        code: {
            type: String,
            required: true
        },
        used: {
            type: Boolean,
            default: false
        },
        createdAt: {
            type: Date,
            default: Date.now
        }
    }],
    twoFactorVerified: {
        type: Boolean,
        default: false // True after user successfully verifies during setup
    },
    twoFactorPermanentBackupCode: {
        type: String,
        select: false, // Don't return in queries by default
        default: null // Hashed permanent backup code (can be used multiple times)
    }
},{ timestamps: true })

const User = mongoose.model("User",userSchema);
export default User;
