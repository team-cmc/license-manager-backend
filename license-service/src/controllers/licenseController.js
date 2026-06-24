const db = require('../config/db');

exports.acquireLicense = async (req, res) => {
    const { productIds, session_guid, mandatoryIds = [] } = req.body;
    const kcUserId = req.user.sub;
    const kcGroupName = req.user.companyId;

    if (!kcGroupName) return res.status(400).json({ error: "User has no company group assigned" });
    if (!Array.isArray(productIds)) return res.status(400).json({ error: "productIds must be an array" });
    if (!session_guid) return res.status(400).json({ error: "session_guid is required" });

    let results = [];
    const client = await db.connect();

    try {
        await client.query('BEGIN');

        for (const productId of productIds) {
            const userRoles = req.user.roles || [];
            if (!userRoles.includes(productId)) {
                console.warn(`[UNAUTHORIZED] User ${kcUserId} tried to acquire ${productId} without role.`);
                results.push({ name: productId, status: false, state: "denied", reason: `User is missing the realm role '${productId}'.` });
                continue;
            }

            const licRes = await client.query(
                `SELECT cl.*, cl.company_id as company_uuid, p.id as product_uuid
                 FROM company_licenses cl
                          JOIN products p ON cl.product_identifier = p.identifier
                 WHERE cl.company_id = $1 AND cl.product_identifier = $2
                     FOR UPDATE OF cl`,
                [kcGroupName, productId]
            );

            if (licRes.rows.length === 0) {
                results.push({ name: productId, status: false, state: "denied", reason: "Company has no license pool for this product." });
                continue;
            }

            const license = licRes.rows[0];

            // Hardware/session conflict (offline license bound to this device, or session taken by another user)
            const hwConflictRes = await client.query(
                `SELECT * FROM user_assignments
                 WHERE session_guid = $1 AND product_identifier = $2 AND company_id = $3`,
                [session_guid, productId, license.company_uuid]
            );

            if (hwConflictRes.rows.length > 0) {
                const conflict = hwConflictRes.rows[0];

                if (conflict.is_offline_license) {
                    const isExpired = conflict.expiry_date && new Date(conflict.expiry_date) < new Date();
                    if (isExpired) {
                         await client.query('DELETE FROM user_assignments WHERE id = $1', [conflict.id]);
                         console.log(`[CLEANUP] Removed expired offline license for device ${session_guid}`);
                    } else {
                         console.warn(`[DENIED] Device ${session_guid} has active offline license.`);
                         results.push({ name: productId, status: false, state: "denied", reason: "Device already has an active offline license for this product." });
                         continue;
                    }
                }
                else if (conflict.kc_user_id !== kcUserId) {
                    // Different (or missing) owner on the same device.
                    // We clear the row and take the seat in any of these cases:
                    //   - kc_user_id is NULL  → orphaned row (no user can /release it)
                    //   - is_active is false  → previous user released or logged out
                    // Otherwise the row belongs to a different active session — deny.
                    if (conflict.kc_user_id === null || !conflict.is_active) {
                        await client.query('DELETE FROM user_assignments WHERE id = $1', [conflict.id]);
                        console.log(`[TAKEOVER] Cleared stale assignment on device ${session_guid} (previous user=${conflict.kc_user_id ?? 'NULL/orphaned'}, active=${conflict.is_active}).`);
                    } else {
                        console.warn(`[DENIED] Device ${session_guid} currently held by user ${conflict.kc_user_id} (active session).`);
                        results.push({
                            name: productId,
                            status: false,
                            state: "denied",
                            reason: `Device currently held by another active session (user ${conflict.kc_user_id}). Release that session first.`
                        });
                        continue;
                    }
                }
            }

            const assignmentRes = await client.query(
                `SELECT * FROM user_assignments
                 WHERE kc_user_id = $1 AND product_identifier = $2 AND company_id = $3`,
                [kcUserId, productId, license.company_uuid]
            );
            let current = assignmentRes.rows[0];

            if (license.is_floating) {
                if (current?.is_active) {
                    // Already holds an active seat — idempotent refresh.
                    await client.query(
                        'UPDATE user_assignments SET last_heartbeat = NOW(), session_guid = $2 WHERE id = $1',
                        [current.id, session_guid]
                    );
                    results.push({ name: productId, status: true, state: "renewed", reason: "Already acquired — heartbeat refreshed." });
                } else {
                    const countRes = await client.query(
                        `SELECT count(*) FROM user_assignments
                         WHERE company_id = $1 AND product_identifier = $2 AND is_active = true`,
                        [license.company_uuid, productId]
                    );

                    const activeSeats = parseInt(countRes.rows[0].count);

                    if (activeSeats >= license.total_seats) {
                        results.push({ name: productId, status: false, state: "denied", reason: "No seats available in the pool." });
                    } else {
                        // Either no row yet, or an inactive row from a previous /release.
                        const wasReactivated = !!current;
                        await client.query(
                            `INSERT INTO user_assignments (kc_user_id, company_id, product_identifier, is_active, last_heartbeat, session_guid)
                             VALUES ($1, $2, $3, true, NOW(), $4)
                                 ON CONFLICT (kc_user_id, product_identifier, company_id) WHERE kc_user_id IS NOT NULL
                                 DO UPDATE SET is_active = true, last_heartbeat = NOW(), session_guid = $4`,
                            [kcUserId, license.company_uuid, productId, session_guid]
                        );
                        results.push({
                            name: productId,
                            status: true,
                            state: wasReactivated ? "reactivated" : "acquired",
                            reason: wasReactivated ? "Previously released seat reactivated." : "Seat acquired."
                        });
                    }
                }
            } else {
                // Node-locked
                if (!current) {
                    console.warn(`[GHOST ROLE] User ${kcUserId} on product ${productId}`);
                    await client.query(
                        `INSERT INTO ghost_roles (kc_user_id, product_identifier, company_id)
                         VALUES ($1, $2, $3)
                         ON CONFLICT DO NOTHING`,
                        [kcUserId, productId, license.company_uuid]
                    );
                    results.push({ name: productId, status: false, state: "denied", reason: "Node-locked license not assigned to this user." });
                } else {
                    const wasActive = current.is_active;
                    await client.query(
                        'UPDATE user_assignments SET last_heartbeat = NOW(), is_active = true, session_guid = $2 WHERE id = $1',
                        [current.id, session_guid]
                    );
                    results.push({
                        name: productId,
                        status: true,
                        state: wasActive ? "renewed" : "reactivated",
                        reason: wasActive ? "Already acquired — heartbeat refreshed." : "Previously released seat reactivated."
                    });
                }
            }
        }

        if (Array.isArray(mandatoryIds) && mandatoryIds.length > 0) {
            const failedMandatory = mandatoryIds.filter(mId => {
                const r = results.find(x => x.name === mId);
                return !r || r.status === false;
            });

            if (failedMandatory.length > 0) {
                await client.query('ROLLBACK');

                const reasonMsg = `Not Acquired due to Mandatory Failure of ${failedMandatory.join(', ')}`;
                results = results.map(r => r.status ? { name: r.name, status: false, reason: reasonMsg } : r);

                return res.status(403).json({
                    products: results,
                    reason: "Mandatory products not available. No licenses acquired."
                });
            }
        }

        await client.query('COMMIT');
        res.json({ products: results });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Acquire Error:", err);
        res.status(500).json({ error: "Internal Server Error" });
    } finally {
        client.release();
    }
};

exports.heartbeat = async (req, res) => {
    const { productIds, session_guid, mandatoryIds = [] } = req.body;
    const kcUserId = req.user.sub;

    if (!Array.isArray(productIds)) return res.status(400).json({ error: "productIds must be an array" });
    if (!session_guid) return res.status(400).json({ error: "session_guid is required" });

    const client = await db.connect();

    try {
        await client.query('BEGIN');

        const updateResult = await client.query(
            `UPDATE user_assignments
             SET last_heartbeat = NOW()
             WHERE kc_user_id = $1
               AND product_identifier = ANY($2)
               AND is_active = true
               AND session_guid = $3
                 RETURNING product_identifier`,
            [kcUserId, productIds, session_guid]
        );

        const updatedIds = updateResult.rows.map(r => r.product_identifier);
        const missingIds = productIds.filter(id => !updatedIds.includes(id));

        let statusDetails = {};
        if (missingIds.length > 0) {
            const checkResult = await client.query(
                `SELECT product_identifier, session_guid, is_active
             FROM user_assignments
             WHERE product_identifier = ANY($1)`,
                [missingIds]
            );

            checkResult.rows.forEach(row => {
                if (!row.is_active) {
                    statusDetails[row.product_identifier] = "License was released or revoked since last call. Call /acquire to re-claim a seat.";
                } else if (row.session_guid !== session_guid) {
                    statusDetails[row.product_identifier] = row.session_guid
                        ? "Session was taken over by another device. Call /acquire to re-claim."
                        : "Session was force-released by an administrator. Call /acquire to re-claim.";
                }
            });
        }

        let results = productIds.map(id => {
            const success = updatedIds.includes(id);
            return {
                name: id,
                status: success,
                state: success ? "alive" : "lost",
                reason: success ? "Heartbeat acknowledged." : (statusDetails[id] || "No active assignment found. Call /acquire first.")
            };
        });

        if (Array.isArray(mandatoryIds) && mandatoryIds.length > 0) {
            const missingMandatory = mandatoryIds.filter(id => !updatedIds.includes(id));
            if (missingMandatory.length > 0) {
                await client.query('ROLLBACK');

                const reasonMsg = `Not Updated due to Mandatory Failure of ${missingMandatory.join(', ')}`;

                results = productIds.map(id => {
                    const success = updatedIds.includes(id);
                    return {
                        name: id,
                        status: false,
                        reason: success ? reasonMsg : (statusDetails[id] || "No assignment found")
                    };
                });

                return res.status(403).json({
                    products: results,
                    reason: "Mandatory products lost. Session revoked."
                });
            }
        }

        await client.query('COMMIT');
        res.json({ products: results });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
};

exports.releaseLicense = async (req, res) => {
    const { productIds } = req.body;
    const kcUserId = req.user.sub;
    const kcGroupName = req.user.companyId;

    if (!Array.isArray(productIds)) return res.status(400).json({ error: "productIds must be an array" });

    try {
        const result = await db.query(
            `UPDATE user_assignments ua
             SET is_active = false, last_heartbeat = NOW()
             WHERE ua.company_id = $3
             AND ua.kc_user_id = $1
             AND ua.product_identifier = ANY($2)
             RETURNING ua.product_identifier`,
            [kcUserId, productIds, kcGroupName]
        );

        const released = result.rows.map(r => r.product_identifier);
        res.json({
            success: true,
            releasedProducts: released
        });
    } catch (err) {
        console.error("[RELEASE ERROR]", err.message);
        res.status(500).json({ error: err.message });
    }
};
