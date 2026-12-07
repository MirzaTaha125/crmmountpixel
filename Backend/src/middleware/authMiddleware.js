// middleware/authMiddleware.js
import jwt from "jsonwebtoken";
import User from "../model/User.js";
import Client from "../model/Client.js";

export const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Check if it's a client token
    if (decoded.type === 'Client') {
      const client = await Client.findById(decoded.id).select("-password");
      if (!client) {
        return res.status(404).json({ message: "Client not found" });
      }
      req.client = client;
      req.user = null; // Clear user if it's a client
      return next();
    }
    
    // Otherwise, it's a user token
    const user = await User.findById(decoded.id).select("-Password -Confirm_Password");
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }
    // Deactivated after signing in: the token is still valid, the account is
    // not. 401 makes the frontend end the session straight away.
    if (user.isActive === false) {
      return res.status(401).json({ message: "This account has been deactivated.", code: "ACCOUNT_INACTIVE" });
    }

    req.user = user;
    req.client = null; // Clear client if it's a user
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

// Run after authMiddleware on internal-only data (payroll, loans). authMiddleware
// also admits client (customer) tokens; this turns those away so a customer
// login can never read staff salaries.
export const staffOnly = (req, res, next) => {
  if (!req.user) return res.status(403).json({ message: "Staff access only" });
  next();
};

// Run after authMiddleware on actions only an administrator may take, such as
// creating users or changing someone's role.
export const adminOnly = (req, res, next) => {
  if (!req.user || req.user.Role !== 'Admin') {
    return res.status(403).json({ message: "Administrator access required" });
  }
  next();
};

// Optional auth — if a valid Bearer token is present, populate req.user (or req.client);
// otherwise continue unauthenticated. Never blocks the request. Used on routes that must
// stay publicly reachable but should still attribute the acting user when known (audit logs).
export const optionalAuth = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return next();
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    if (decoded.type === 'Client') {
      req.client = await Client.findById(decoded.id).select("-password");
    } else {
      const user = await User.findById(decoded.id).select("-Password -Confirm_Password");
      // A deactivated account is treated as nobody, not as the acting user.
      if (user && user.isActive !== false) req.user = user;
    }
  } catch {
    // Invalid/expired token — proceed as unauthenticated rather than rejecting.
  }

  next();
};

// Client-specific middleware (only allows clients)
export const clientAuthMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "No token provided" });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    if (decoded.type !== 'Client') {
      return res.status(403).json({ message: "Client access required" });
    }
    
    const client = await Client.findById(decoded.id).select("-password");
    if (!client) {
      return res.status(404).json({ message: "Client not found" });
    }
    
    req.client = client;
    next();
  } catch (err) {
    return res.status(401).json({ message: "Invalid or expired token" });
  }
};

export default authMiddleware;
