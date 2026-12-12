const jwt = require('jsonwebtoken');
const Auth = require('../../model/auth');
const User = require('../../model/user');

// Validates a JWT completely:
//  1) signature + expiry (jsonwebtoken)
//  2) the token MUST carry an expiry claim (old never-expiring tokens are rejected)
//  3) the token MUST be the one currently stored for the account, so logging
//     out, changing the password or deleting the account really kills it.
// Returns { decoded, email } or null.
const validateToken = async (token) => {
    try {
        const decoded = jwt.verify(token, process.env.kEY_ENCRYPT);
        if (!decoded || !decoded.exp) return null;

        const authDoc = await Auth.findById(decoded._id).select('token email').lean();
        if (!authDoc || !authDoc.token || authDoc.token !== token) return null;

        return { decoded, email: authDoc.email };
    } catch (error) {
        return null;
    }
};

const verfiyToken = async (req, res, next) => {
    const token = req.header('access_token');

    if (!token) {
        return res.status(400).json('access denied');
    }

    const session = await validateToken(token);
    if (!session) {
        return res.status(401).json('invalid token');
    }

    req.user = session.decoded;
    next();
};

// The JWT carries the *Auth* document id, while most resources are keyed by
// the *User* document id. Both belong to the same person (linked by email),
// so a non-admin is allowed to access either of the two ids, and nothing else.
const getOwnIds = async (authId) => {
    const ids = [String(authId)];

    const authDoc = await Auth.findById(authId).select('email').lean();
    if (authDoc) {
        const userDoc = await User.findOne({
            $or: [
                { email: authDoc.email },
                { SearchEmail: String(authDoc.email).toLowerCase() },
            ],
        })
            .select('_id')
            .lean();
        if (userDoc) ids.push(String(userDoc._id));
    }
    return ids;
};

// Admin: any resource. Regular user: only their own resource.
const verfiyUser = (req, res, next) => {
    verfiyToken(req, res, async () => {
        try {
            if (req.user.isAdmin === true) return next();

            const requestedId = String(req.params.id || req.params.userId || '');
            if (!requestedId) {
                return res.status(403).json('you are not authorized');
            }

            const ownIds = await getOwnIds(req.user._id);
            if (ownIds.includes(requestedId)) return next();

            return res.status(403).json('you are not authorized');
        } catch (error) {
            return res.status(403).json('you are not authorized');
        }
    });
};

const verfiyAdmin = (req, res, next) => {
    verfiyToken(req, res, () => {
        if (req.user.isAdmin === true) {
            next();
        } else {
            res.status(403).json('you are not authorized as admin');
        }
    });
};

module.exports = { verfiyUser, verfiyToken, verfiyAdmin, validateToken };
