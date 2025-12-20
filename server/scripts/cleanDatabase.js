{/* Database cleanup script - deletes all users, posts, and OTP records */}

require('dotenv').config();
const mongoose = require('mongoose');
const Post = require('../models/postModel');
const User = require('../models/userModel');
const userOtpVerification = require('../models/otpVerificationModel');

const cleanDatabase = async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);
    console.log('Connected to MongoDB');

    // Count records before deletion
    const postCount = await Post.countDocuments();
    const userCount = await User.countDocuments();
    const otpCount = await userOtpVerification.countDocuments();

    console.log(`\nCurrent database state:`);
    console.log(`- Posts: ${postCount}`);
    console.log(`- Users: ${userCount}`);
    console.log(`- OTP Records: ${otpCount}`);

    // Confirm deletion
    console.log('\n⚠️  WARNING: This will delete ALL data!');
    console.log('Press Ctrl+C to cancel, or wait 5 seconds to continue...');
    
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Delete all records
    const deletedPosts = await Post.deleteMany({});
    const deletedUsers = await User.deleteMany({});
    const deletedOTPs = await userOtpVerification.deleteMany({});

    console.log('\n✅ Database cleaned:');
    console.log(`- Deleted ${deletedPosts.deletedCount} posts`);
    console.log(`- Deleted ${deletedUsers.deletedCount} users`);
    console.log(`- Deleted ${deletedOTPs.deletedCount} OTP records`);
    console.log('\n✨ Database is now empty and ready for fresh data!');

    await mongoose.connection.close();
    process.exit(0);
  } catch (error) {
    console.error('Cleanup error:', error);
    process.exit(1);
  }
};

cleanDatabase();

