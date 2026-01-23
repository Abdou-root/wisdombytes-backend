{/* User controllers Backend*/}


const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
require('dotenv').config();
const { v4: uuid } = require('uuid')
const User = require('../models/userModel')
const HttpError = require("../models/errorModel")
const userOtpVerification = require("../models/otpVerificationModel")
const mongoose = require('mongoose');
const { validateAvatar } = require('../utils/fileValidation');
const cloudinary = require('../config/cloudinary');
const { Resend } = require('resend');

// Initialize Resend for email verification
const resend = new Resend(process.env.RESEND_API_KEY);


const sendOtpVerificationEmail = async ({ _id, email }) => {
    try {
        // Verify Resend API key is set
        if (!process.env.RESEND_API_KEY) {
            console.error('Resend API key not configured');
            throw new Error('Email service not configured');
        }

        const otp = `${Math.floor(100000 + Math.random() * 900000)}`;
        
        // Save OTP to database first
        const salt = await bcrypt.genSalt(10);
        const hashedOTP = await bcrypt.hash(otp, salt);
        const newOtpVerification = new userOtpVerification({
            userId: _id,
            otp: hashedOTP,
            createdAt: Date.now(),
            expiresAt: Date.now() + 3600000,
        });

        await newOtpVerification.save();
        console.log(`OTP saved for user ${_id}`);

        // Send email using Resend (much faster!)
        const { data, error } = await resend.emails.send({
            from: 'WisdomBytes <onboarding@resend.dev>', // Use your verified domain or Resend's default
            to: email,
            subject: "Email Verification - WisdomBytes",
            html: `<p>Enter <b>${otp}</b> in the app to verify your email address and complete the signup</p>
            <p>This code <b>expires in 1 hour</b></p>`,
        });

        if (error) {
            console.error('Resend API error:', error);
            throw new Error(`Failed to send email: ${error.message}`);
        }

        console.log(`OTP email sent successfully to ${email} via Resend`);
        return { success: true };
    } catch (error) {
        console.error('Error sending OTP email:', error.message);
        console.error('Full error:', error);
        throw error; // Re-throw so caller can handle
    }
}

//============== Register User =============//
// POST: api/users/register
// UNPROTECTED


const registerUser = async (req, res, next) => {
    try {
        const { name, email, password, password2 } = req.body;
        if (!name || !email || !password) {
            return next(new HttpError("Fill in all the fields", 422))
        }

        const newEmail = email.toLowerCase()
        const emailRegex = /^[a-zA-Z0-9._-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,4}$/;

        if (!emailRegex.test(newEmail)) {
            return next(new HttpError("Invalid Email Format!", 422));
        }

        const emailExists = await User.findOne({ email: newEmail });
        if (emailExists) {
            return next(new HttpError("Email Already Exists!", 422));
        }


        if ((password.trim()).length < 8) {
            return next(new HttpError("Password too short", 422))
        }

        if (password != password2) {
            return next(new HttpError("Passwords do not match", 422))
        }
        const salt = await bcrypt.genSalt(10);
        const hashedPassword = await bcrypt.hash(password, salt);
        const newUser = await User.create({ name, email: newEmail, password: hashedPassword });

        // Try to send OTP email, but don't fail registration if it fails
        let emailSent = false;
        let emailError = null;
        try {
            await sendOtpVerificationEmail(newUser);
            emailSent = true;
        } catch (emailErr) {
            console.error('Failed to send OTP email:', emailErr.message);
            emailError = emailErr.message;
            // Continue anyway - user can request resend
        }

        res.status(201).json({
            status: "pending",
            message: `New User ${newUser.email} registered${emailSent ? '' : ' (Email sending failed - please use resend)'}`,
            userId: newUser._id.toString(),
            emailSent: emailSent,
            ...(emailError && { emailError: 'Email sending failed. Please use resend OTP.' })
        });



    } catch (error) {
        return next(new HttpError("User Registration Failed!", 422));
    }
}


const verifyOTP = async (req, res, next) => {
    try {

        const { otp, userId } = req.body;
        if (!otp || !userId) {
            console.error("OTP or UserId is missing:", { otp, userId });
            return next(new HttpError("Please provide all OTP details", 422))
        }
        if (!mongoose.Types.ObjectId.isValid(userId)) {
            console.error("Invalid UserId format:", userId);
            return next(new HttpError("Invalid UserId format", 422));
        }
        const objectId = new mongoose.Types.ObjectId(userId);

        const userOtpVerificationRecord = await userOtpVerification.find({ userId: objectId });

        if (userOtpVerificationRecord.length <= 0) {
            // no record
            return next(new HttpError("Account doesn't exist or has already been verified"))
        }
        const { expiresAt } = userOtpVerificationRecord[0];
        const hashedOTP = userOtpVerificationRecord[0].otp;

        if (expiresAt < Date.now()) {
            // expired otp
            await userOtpVerification.deleteMany({ userId: objectId });
            return next(new HttpError("Code expired, please request again!", 422))
        }
        const validOTP = await bcrypt.compare(otp, hashedOTP);
        if (!validOTP) {
            return next(new HttpError("Invalid code entered, try again!", 422));
        }

        await User.updateOne({ _id: objectId }, { verified: true })
        await userOtpVerification.deleteMany({ userId: objectId });
        res.json({
            status: "Verified",
            message: "Email verified successfully",
        })
    }

    catch (error) {
        console.error("Error in verifyOTP:", error);
        return next(new HttpError(error.message || "Verification failed", 500));
    }
}
const resendOTP = async (req, res, next) => {
    try {
        let { userId, email } = req.body;
        if (!userId || !email) {
            return next(new HttpError("Empty user details not allowed", 422))
        }
        
        // Check if OTP was sent recently (prevent spam)
        const recentOTP = await userOtpVerification.findOne({ userId }).sort({ createdAt: -1 });
        if (recentOTP && (Date.now() - recentOTP.createdAt) < 60000) { // 1 minute cooldown
            return next(new HttpError("Please wait before requesting another OTP", 429))
        }
        
        await userOtpVerification.deleteMany({ userId });
        
        try {
            await sendOtpVerificationEmail({ _id: userId, email });
            res.json({
                status: "Success",
                message: "OTP sent successfully",
            });
        } catch (emailErr) {
            console.error('Failed to resend OTP:', emailErr.message);
            return next(new HttpError("Failed to send OTP email. Please check email configuration.", 500));
        }
    } catch (error) {
        return next(new HttpError(error.message || "Failed to resend OTP", 500));
    }
}







//============== Login User =============//
// POST: api/users/login
// UNPROTECTED

const loginUser = async (req, res, next) => {
    try {
        const { email, password } = req.body;
        if (!email || !password) {
            return next(new HttpError("Fill in all fields", 422))
        }
        const newEmail = email.toLowerCase();
        const user = await User.findOne({ email: newEmail })
        if (!user) {
            return next(new HttpError("Invalid credentials", 422))
        }
        const comparePass = await bcrypt.compare(password, user.password)
        if (!comparePass) {
            return next(new HttpError("Passwords do not match", 422))
        }

        const { _id: id, name } = user;
        const token = jwt.sign({ id, name }, process.env.JWT_SECRET, { expiresIn: "1d" })

        // Cookie configuration - secure in production
        const isProduction = process.env.NODE_ENV === 'production';
        const cookieOptions = {
            httpOnly: true,
            secure: isProduction, // Must be true for sameSite: 'none'
            sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-site cookies
            maxAge: 24 * 60 * 60 * 1000, // 24 hours
            path: '/',
            domain: undefined // Let browser set domain automatically
        };

        res.cookie('token', token, cookieOptions);

        res.status(200).json({ id, name });

    } catch (error) {
        return next(new HttpError("Login failed. Please check your credentials.", 422))
    }
}

//============== User Profile =============//
// POST: api/users/logout
// PROTECTED
const logoutUser = (req, res, next) => {
    try {
        // Clear the cookie by setting it with an expired date
        const isProduction = process.env.NODE_ENV === 'production';
        res.cookie('token', '', { 
            httpOnly: true, 
            secure: isProduction,
            sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-site cookies
            expires: new Date(0), 
            path: '/',
            domain: undefined // Let browser set domain automatically
        });
        res.status(200).json({ message: 'Successfully logged out' });
    } catch (error) {
        next(new HttpError('Logout failed, please try again', 500));
    }
};


//============== User Profile =============//
// GET: api/users/:id
// PROTECTED

const getUser = async (req, res, next) => {

    try {
        const { id } = req.params; // Ensure this is the correct ID
        const user = await User.findById(id).select('-password');
        if (!user) {
            return next(new HttpError("User not found", 404))
        }
        res.status(200).json(user);
    } catch (error) {
        return next(new HttpError(error))
    }
}
const getCurrent = async (req, res, next) => {

    try {
        const user = await User.findById(req.user.id).select('-password');
        if (!user) {
            return res.status(404).json({ message: 'User not found' });
        }
        res.status(200).json(user);
    } catch (error) {
        return next(new HttpError(error))
    }
}


//============== Change Avatar =============//
// POST: api/users/change-avatar
// PROTECTED

const changeAvatar = async (req, res, next) => {
    try {
        if (!req.files.avatar) {
            return next(new HttpError("Please choose an image", 422))
        }


        // fetch user from db
        const user = await User.findById(req.user.id)
        const { avatar } = req.files;
        
        // Validate avatar file
        const avatarValidation = validateAvatar(avatar);
        if (!avatarValidation.valid) {
            return next(new HttpError(avatarValidation.error, 422))
        }

        try {
            // Delete old avatar from Cloudinary if it exists
            if (user.avatar && user.avatar.includes('cloudinary.com')) {
                const publicId = user.avatar.split('/').pop().split('.')[0];
                await cloudinary.uploader.destroy(`wisdombytes/avatars/${publicId}`).catch(err => {
                    console.log('Error deleting old avatar:', err);
                });
            }
            
            // Upload new avatar to Cloudinary
            const uploadOptions = {
                folder: 'wisdombytes/avatars',
                public_id: `avatar_${uuid()}`,
                resource_type: 'auto'
            };
            
            let uploadResult;
            if (avatar.tempFilePath) {
                uploadResult = await cloudinary.uploader.upload(avatar.tempFilePath, uploadOptions);
            } else {
                uploadResult = await new Promise((resolve, reject) => {
                    const uploadStream = cloudinary.uploader.upload_stream(uploadOptions, (error, result) => {
                        if (error) reject(error);
                        else resolve(result);
                    });
                    uploadStream.end(avatar.data);
                });
            }

            const updatedAvatar = await User.findByIdAndUpdate(req.user.id, { avatar: uploadResult.secure_url }, { new: true })
            if (!updatedAvatar) {
                return next(new HttpError("Avatar couldn't be changed", 422))
            }
            res.status(200).json(updatedAvatar)
        } catch (uploadError) {
            return next(new HttpError("File upload failed: " + uploadError.message, 422))
        }

    } catch (error) {
        return next(new HttpError(error))
    }
}


//============== Edit Details =============//
// POST: api/users/edit-user
// PROTECTED

const editUser = async (req, res, next) => {
    try {
        const { name, email, currentPassword, newPassword, confirmNewPassword } = req.body;
        if (!name || !email || !currentPassword || !newPassword) {
            return next(new HttpError("Fill in all fields", 422))
        }


        // fetch user
        const user = await User.findById(req.user.id);
        if (!user) {
            return next(new HttpError("User not found", 403))
        }

        // check if email already exists
        const emailExist = await User.findOne({ email });
        if (emailExist && (emailExist._id.toString() !== req.user.id)) {
            return next(new HttpError("Email already exists", 422))
        }
        // compare curr pwd to db pwd
        const validateUserPassword = await bcrypt.compare(currentPassword, user.password);
        if (!validateUserPassword) {
            return next(new HttpError("Invalid current password", 422))
        }

        // compare new passwords
        if (newPassword !== confirmNewPassword) {
            return next(new HttpError("Passwords do not match", 422))
        }

        // hash new pwd
        const salt = await bcrypt.genSalt(10);
        const hash = await bcrypt.hash(newPassword, salt);

        // update user info
        const newInfo = await User.findByIdAndUpdate(req.user.id, { name, email, password: hash }, { new: true })
        res.status(200).json(newInfo)

    } catch (error) {
        return next(new HttpError(error))
    }
}

//============== Authors =============//
// GET: api/users
// UNPROTECTED

const getAuthors = async (req, res, next) => {
    try {
        const authors = await User.find().select('-password');
        res.json(authors);
    } catch (error) {
        return next(new HttpError(error))
    }
}


module.exports = { registerUser, verifyOTP, resendOTP, loginUser, logoutUser, getUser, getCurrent, changeAvatar, editUser, getAuthors }