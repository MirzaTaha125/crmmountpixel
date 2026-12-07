import User from "../model/User.js";
import Client from "../model/Client.js";
import Employee from "../model/Employee.js";
import bcrypt from "bcryptjs";
import { attachStripeKey } from "../services/affiliateService.js";
import UserPermission from "../model/UserPermission.js";
import jwt from "jsonwebtoken";
import { encrypt } from "../utils/encryption.js";
import { logUserAction, logActivity } from "../services/activityLogService.js";
import { getIO } from "../socket.js";

// The one answer to every failed sign-in — unknown email, wrong password, or
// an inactive account — so none of them can be told apart from outside.
export const LOGIN_FAILED = "Your email or password is incorrect.";

export async function getUsers(req, res) {
  try {
    const users = await User.find().select('-Password -Confirm_Password -twoFactorBackupCodes').sort({ createdAt: -1 });
    res.status(200).json(users);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({
      message: "Error fetching users",
      error: error.message || "An unexpected error occurred"
    });
  }
}

export async function getUser(req, res) {
  try {
    const user = await User.findById(req.params.id).select('-Password -Confirm_Password -workPassword');
    if (!user) return res.status(404).json({ message: "User not found" });
    res.status(200).json({ message: "User found", user });
  } catch (error) {
    res.status(500).json({ message: "Error fetching user", error: error.message || "An unexpected error occurred" });
  }
}

// The role an affiliated account is given. Not offered in the Role dropdown:
// it is assigned by ticking the affiliated box, so the two can never disagree.
export const AFFILIATE_ROLE = 'Affiliate';

// The only permission an affiliated account needs. Granted on creation so an
// administrator does not have to remember a second step in a second screen.
const AFFILIATE_PERMISSIONS = ['create_affiliate_links'];

const clampPercent = (v) => Math.min(100, Math.max(0, Number(v) || 0));

async function grantAffiliatePermissions(userId) {
  await Promise.all(AFFILIATE_PERMISSIONS.map((permissionName) => UserPermission.findOneAndUpdate(
    { userId, permissionName },
    { granted: true },
    { upsert: true },
  )));
}

export async function createUser(req, res) {
  try {
    const {
      First_Name, Last_Name, Email, Password, Confirm_Password, Role,
      workEmail, workEmailName, workPassword, stripeAccountId,
      isAffiliate, stripeSecretKey, commissionPercent,
    } = req.body;

    // Validate required fields
    if (!First_Name || !Last_Name || !Email || !Password || !Confirm_Password) {
      return res.status(400).json({
        message: "Validation error",
        error: "All fields are required"
      });
    }

    // Validate password match
    if (Password !== Confirm_Password) {
      return res.status(400).json({
        message: "Validation error",
        error: "Passwords do not match"
      });
    }

    // Validate work email format if provided
    if (workEmail && !/^\S+@\S+\.\S+$/.test(workEmail)) {
      return res.status(400).json({
        message: "Validation error",
        error: "Invalid work email format"
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ Email: Email.trim() });
    if (existingUser) {
      return res.status(400).json({
        message: "Duplicate entry",
        error: "User with this email already exists"
      });
    }

    // Hash the password before saving
    const hashedPassword = await bcrypt.hash(Password, 10);
    const hashedConfirmPassword = await bcrypt.hash(Confirm_Password, 10);

    // Prepare user data
    const userData = {
      First_Name: First_Name.trim(),
      Last_Name: Last_Name.trim(),
      Email: Email.trim().toLowerCase(),
      Password: hashedPassword,
      Confirm_Password: hashedConfirmPassword,
      // An affiliated account's role is decided for it, not chosen: the whole
      // point is that they get one screen and nothing else.
      Role: isAffiliate ? AFFILIATE_ROLE : (Role || 'Employee'),
    };

    if (isAffiliate) {
      userData.isAffiliate = true;
      userData.commissionPercent = clampPercent(commissionPercent);

      // The key is pasted on this form rather than picked from a list, because
      // an affiliate and their Stripe account arrive together. The same key
      // pasted twice resolves to the one account.
      try {
        const account = await attachStripeKey({
          secretKey: stripeSecretKey,
          label: `${First_Name.trim()} ${Last_Name.trim()}`.trim() || 'Affiliated account',
          userId: req.user?._id,
        });
        userData.stripeAccountId = account._id;
      } catch (err) {
        return res.status(400).json({ message: 'Validation error', error: err.message });
      }
    }

    // Add work email if provided
    if (workEmail) {
      userData.workEmail = workEmail.trim().toLowerCase();
    }

    // Add work email name if provided
    if (workEmailName !== undefined) {
      userData.workEmailName = workEmailName.trim();
    }

    // Encrypt and add work password if provided
    if (workPassword) {
      userData.workPassword = encrypt(workPassword);
    }

    // Which Stripe account this person raises invoices through. Blank means
    // the key in .env, which is how everyone worked before payment accounts.
    if (stripeAccountId !== undefined) {
      userData.stripeAccountId = stripeAccountId || null;
    }

    const user = await User.create(userData);
    if (userData.isAffiliate) await grantAffiliatePermissions(user._id);

    // Log activity (only for admin actions)
    if (req.user && req.user.Role === 'Admin') {
      await logUserAction(
        req.user._id,
        'user_created',
        `Created user: ${user.First_Name} ${user.Last_Name} (${user.Email}) with role ${user.Role}`,
        { userId: user._id, email: user.Email, role: user.Role },
        req
      );
    }

    // Don't send password in response
    const userResponse = user.toObject();
    delete userResponse.Password;
    delete userResponse.Confirm_Password;
    delete userResponse.workPassword;

    res.status(201).json({ message: "User created successfully", user: userResponse });
  } catch (error) {
    console.error('Error creating user:', error);

    if (error.name === 'ValidationError') {
      const validationErrors = Object.values(error.errors).map(err => err.message);
      return res.status(400).json({
        message: "Validation error",
        error: validationErrors.join(', ')
      });
    }

    if (error.code === 11000) {
      return res.status(400).json({
        message: "Duplicate entry",
        error: "User with this email already exists"
      });
    }

    res.status(500).json({
      message: "Error creating user",
      error: error.message || "An unexpected error occurred"
    });
  }
}

export async function updateUser(req, res) {
  try {
    const {
      First_Name, Last_Name, Email, Password, Confirm_Password, Role,
      workEmail, workEmailName, workPassword, stripeAccountId,
      isAffiliate, stripeSecretKey, commissionPercent,
    } = req.body;

    // Prepare update fields
    let updateFields = {};

    if (First_Name !== undefined) updateFields.First_Name = First_Name.trim();
    if (Last_Name !== undefined) updateFields.Last_Name = Last_Name.trim();
    if (Email !== undefined) updateFields.Email = Email.trim().toLowerCase();
    if (Role !== undefined) updateFields.Role = Role;

    // Hash passwords if provided
    if (Password) {
      updateFields.Password = await bcrypt.hash(Password, 10);
    }
    if (Confirm_Password) {
      updateFields.Confirm_Password = await bcrypt.hash(Confirm_Password, 10);
    }

    // Handle work email
    if (workEmail !== undefined) {
      if (workEmail && !/^\S+@\S+\.\S+$/.test(workEmail)) {
        return res.status(400).json({
          message: "Validation error",
          error: "Invalid work email format"
        });
      }
      updateFields.workEmail = workEmail ? workEmail.trim().toLowerCase() : '';
    }

    // Handle work email name
    if (workEmailName !== undefined) {
      updateFields.workEmailName = workEmailName ? workEmailName.trim() : '';
    }

    // Encrypt and handle work password if provided
    if (workPassword !== undefined) {
      updateFields.workPassword = workPassword ? encrypt(workPassword) : '';
    }

    if (stripeAccountId !== undefined) {
      updateFields.stripeAccountId = stripeAccountId || null;
    }

    if (isAffiliate !== undefined) {
      updateFields.isAffiliate = !!isAffiliate;
      // Turning the flag on takes the role with it; turning it off hands the
      // role back to whatever was chosen, falling back to Employee.
      updateFields.Role = isAffiliate
        ? AFFILIATE_ROLE
        : (Role && Role !== AFFILIATE_ROLE ? Role : 'Employee');
    }
    if (commissionPercent !== undefined) {
      updateFields.commissionPercent = clampPercent(commissionPercent);
    }

    // A blank key means "leave it alone" — the form never has the real one to
    // send back, so an empty field must not detach the account.
    if (stripeSecretKey?.trim()) {
      try {
        const account = await attachStripeKey({
          secretKey: stripeSecretKey,
          label: `${First_Name || ''} ${Last_Name || ''}`.trim() || 'Affiliated account',
          userId: req.user?._id,
        });
        updateFields.stripeAccountId = account._id;
      } catch (err) {
        return res.status(400).json({ message: 'Validation error', error: err.message });
      }
    }

    const user = await User.findByIdAndUpdate(req.params.id, updateFields, { new: true });
    if (updateFields.isAffiliate) await grantAffiliatePermissions(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });

    // Log activity (only for admin actions)
    if (req.user && req.user.Role === 'Admin') {
      await logUserAction(
        req.user._id,
        'user_updated',
        `Updated user: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
        { userId: user._id, email: user.Email, changes: updateFields },
        req
      );
    }

    // Don't send password in response
    const userResponse = user.toObject();
    delete userResponse.Password;
    delete userResponse.Confirm_Password;
    delete userResponse.workPassword;

    res.status(200).json({ message: "User updated successfully", user: userResponse });
  } catch (error) {
    console.error('Error updating user:', error);
    res.status(500).json({ message: "Error updating user", error: error.message || "An unexpected error occurred" });
  }
}

export async function deleteUser(req, res) {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) return res.status(404).json({ message: "User not found" });

    // An employee linked to this login loses the link, not their record.
    await Employee.updateMany({ userId: user._id }, { $set: { userId: null } });

    // Log activity (only for admin actions)
    if (req.user && req.user.Role === 'Admin') {
      await logUserAction(
        req.user._id,
        'user_deleted',
        `Deleted user: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
        { userId: user._id, email: user.Email, role: user.Role },
        req
      );
    }

    res.status(200).json({ message: "User deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Error deleting user", error });
  }
}

// PUT /api/users/:id/status  { active: boolean }
//
// Switches an account off (or back on) without deleting anything: affiliated
// accounts included. Off means no sign-in, and any open session ends on its
// next request (authMiddleware) and its live connection is closed here.
export async function setUserStatus(req, res) {
  try {
    if (typeof req.body?.active !== 'boolean') {
      return res.status(400).json({ message: "Say whether the account should be active." });
    }
    const active = req.body.active;
    const user = await User.findById(req.params.id).select('-Password -Confirm_Password -workPassword');
    if (!user) return res.status(404).json({ message: "User not found" });

    if (!active) {
      if (String(user._id) === String(req.user._id)) {
        return res.status(400).json({ message: "You can't deactivate your own account." });
      }
      // Never leave the system without anyone who can switch accounts back on.
      if (user.Role === 'Admin') {
        const otherAdmins = await User.countDocuments({
          _id: { $ne: user._id }, Role: 'Admin', isActive: { $ne: false },
        });
        if (otherAdmins === 0) {
          return res.status(400).json({ message: "This is the only active administrator. Make someone else an administrator first." });
        }
      }
    }

    if ((user.isActive !== false) === active) {
      return res.status(200).json({ message: active ? "Already active" : "Already inactive", user });
    }

    user.isActive = active;
    user.deactivatedAt = active ? null : new Date();
    user.deactivatedBy = active ? null : req.user._id;
    await user.save();

    if (!active) {
      try { getIO().in(String(user._id)).disconnectSockets(true); } catch { /* socket not up — nothing to close */ }
    }

    await logUserAction(
      req.user._id,
      active ? 'user_activated' : 'user_deactivated',
      `${active ? 'Activated' : 'Deactivated'} ${user.isAffiliate ? 'affiliated account' : 'user'}: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
      { userId: user._id, email: user.Email, role: user.Role, isAffiliate: !!user.isAffiliate },
      req
    );

    res.status(200).json({ message: active ? "Account activated" : "Account deactivated", user });
  } catch (error) {
    res.status(500).json({ message: "Error changing the account status", error: error.message });
  }
}

export async function loginUser(req, res) {
  try {
    const { Email, Password } = req.body;

    // Validate input
    if (!Email || !Password) {
      return res.status(400).json({
        message: "Validation error",
        error: "Email and password are required"
      });
    }

    const email = Email.trim().toLowerCase();

    // First check if it's a client
    const client = await Client.findOne({ email });
    if (client && client.password) {
      const isMatch = await bcrypt.compare(Password, client.password);
      if (isMatch) {
        // Generate JWT token for client
        const token = jwt.sign(
          { id: client._id, type: 'Client', email: client.email },
          process.env.JWT_SECRET,
          { expiresIn: "7d" }
        );

        // Log client login
        await logActivity({
          userId: client._id,
          action: 'client_login',
          entityType: 'Client',
          entityId: client._id,
          description: `Client logged in: ${client.name} (${client.email})`,
          details: { clientId: client._id, email: client.email, name: client.name },
          module: 'Authentication',
          req
        });

        return res.status(200).json({
          message: "Login successful",
          client: {
            id: client._id,
            name: client.name,
            email: client.email,
            phone: client.phone,
            companyName: client.companyName,
            brand: client.brand || '',
            type: 'Client',
            token
          }
        });
      } else {
        // Log failed client login attempt
        await logActivity({
          userId: null,
          action: 'client_login_failed',
          entityType: 'Client',
          description: `Failed login attempt for client email: ${email}`,
          details: { email, reason: 'Invalid password' },
          module: 'Authentication',
          req
        });
      }
    }

    // If not a client or client password doesn't match, check for user
    const user = await User.findOne({ Email: email });
    if (!user) {
      // Log failed login attempt (user not found)
      await logActivity({
        userId: null,
        action: 'user_login_failed',
        entityType: 'User',
        description: `Failed login attempt for email: ${email} (User not found)`,
        details: { email, reason: 'User not found' },
        module: 'Authentication',
        req
      });

      return res.status(401).json({
        message: LOGIN_FAILED,
        error: LOGIN_FAILED
      });
    }

    // Compare the provided password with the hashed password
    const isMatch = await bcrypt.compare(Password, user.Password);
    if (!isMatch) {
      // Log failed login attempt (wrong password)
      await logActivity({
        userId: user._id,
        action: 'user_login_failed',
        entityType: 'User',
        entityId: user._id,
        description: `Failed login attempt for user: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
        details: { userId: user._id, email: user.Email, reason: 'Invalid password' },
        module: 'Authentication',
        req
      });

      return res.status(401).json({
        message: LOGIN_FAILED,
        error: LOGIN_FAILED
      });
    }

    // Right password, switched-off account. Answered exactly like a wrong
    // password (same status, same words), so the reply never reveals that the
    // account exists or that it was switched off. The real reason is in the
    // activity log for administrators.
    if (user.isActive === false) {
      await logActivity({
        userId: user._id,
        action: 'user_login_blocked_inactive',
        entityType: 'User',
        entityId: user._id,
        description: `Sign-in refused, account inactive: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
        details: { userId: user._id, email: user.Email },
        module: 'Authentication',
        req
      });
      return res.status(401).json({
        message: LOGIN_FAILED,
        error: LOGIN_FAILED
      });
    }

    // Check for 2FA enabled
    const userWith2FA = await User.findById(user._id).select('+twoFactorSecret');
    const requires2FA = userWith2FA.twoFactorEnabled && userWith2FA.twoFactorVerified;

    if (requires2FA) {
      // Generate temporary session token (expires in 5 minutes) for 2FA verification
      const tempToken = jwt.sign(
        { id: user._id, Role: user.Role, temp: true, purpose: '2fa_verification' },
        process.env.JWT_SECRET,
        { expiresIn: "5m" }
      );

      // Log password verification success (2FA pending)
      await logActivity({
        userId: user._id,
        action: 'user_login_password_verified',
        entityType: 'User',
        entityId: user._id,
        description: `Password verified for ${user.First_Name} ${user.Last_Name}, 2FA required`,
        details: { userId: user._id, email: user.Email, role: user.Role },
        module: 'Authentication',
        req
      });

      // Return temporary token and indicate 2FA is required
      return res.status(200).json({
        message: "Password verified. 2FA required.",
        requires2FA: true,
        userId: user._id,
        tempToken: tempToken
      });
    }

    // Generate JWT token (normal login, no 2FA)
    const token = jwt.sign(
      { id: user._id, Role: user.Role },
      process.env.JWT_SECRET,
      { expiresIn: "7d" }
    );

    // Log successful user login
    await logUserAction(
      user._id,
      'user_login',
      `User logged in: ${user.First_Name} ${user.Last_Name} (${user.Email})`,
      { userId: user._id, email: user.Email, role: user.Role },
      req
    );

    // Only return necessary user info
    res.status(200).json({
      message: "Login successful",
      requires2FA: false,
      user: {
        id: user._id,
        First_Name: user.First_Name,
        Last_Name: user.Last_Name,
        Email: user.Email,
        Role: user.Role,
        isAffiliate: !!user.isAffiliate,
        token
      }
    });
  } catch (error) {
    console.error('Error during login:', error);
    res.status(500).json({
      message: "Server error",
      error: error.message || "An unexpected error occurred"
    });
  }
}

// Logout endpoint for users
export async function logoutUser(req, res) {
  try {
    if (!req.user) {
      return res.status(401).json({
        message: "Not authenticated",
        error: "User not authenticated"
      });
    }

    // Log user logout
    await logUserAction(
      req.user._id,
      'user_logout',
      `User logged out: ${req.user.First_Name} ${req.user.Last_Name} (${req.user.Email})`,
      { userId: req.user._id, email: req.user.Email, role: req.user.Role },
      req
    );

    res.status(200).json({
      message: "Logout successful"
    });
  } catch (error) {
    console.error('Error during logout:', error);
    res.status(500).json({
      message: "Server error",
      error: error.message || "An unexpected error occurred"
    });
  }
}
