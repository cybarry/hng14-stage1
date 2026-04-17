const express = require("express");
const axios = require("axios");
const { uuidv7 } = require("uuidv7");
const { pool } = require("./db");

const router = express.Router();

// --- Helpers ---

const getAgeGroup = (age) => {
    if (age <= 12) return "child";
    if (age <= 19) return "teenager";
    if (age <= 59) return "adult";
    return "senior";
};

const fetchExternal = async (name) => {
    const [genderRes, ageRes, nationRes] = await Promise.all([
        axios.get(`https://api.genderize.io?name=${name}`, { timeout: 8000 }),
        axios.get(`https://api.agify.io?name=${name}`, { timeout: 8000 }),
        axios.get(`https://api.nationalize.io?name=${name}`, { timeout: 8000 }),
    ]);

    const genderData = genderRes.data;
    const ageData = ageRes.data;
    const nationData = nationRes.data;

    // Validate Genderize
    if (!genderData.gender || genderData.count === 0) {
        throw { code: 502, api: "Genderize" };
    }

    // Validate Agify
    if (ageData.age === null || ageData.age === undefined) {
        throw { code: 502, api: "Agify" };
    }

    // Validate Nationalize
    if (!nationData.country || nationData.country.length === 0) {
        throw { code: 502, api: "Nationalize" };
    }

    // Pick highest probability country
    const topCountry = nationData.country.reduce((a, b) =>
        a.probability > b.probability ? a : b
    );

    return {
        gender: genderData.gender,
        gender_probability: genderData.probability,
        sample_size: genderData.count,
        age: ageData.age,
        age_group: getAgeGroup(ageData.age),
        country_id: topCountry.country_id,
        country_probability: topCountry.probability,
    };
};

// --- POST /api/profiles ---
router.post("/profiles", async (req, res) => {
    const { name } = req.body;

    // 400 — missing or empty
    if (name === undefined || name === null || name === "") {
        return res.status(400).json({
            status: "error",
            message: "Missing or empty name",
        });
    }

    // 422 — not a string
    if (typeof name !== "string") {
        return res.status(422).json({
            status: "error",
            message: "name must be a string",
        });
    }

    const cleanName = name.trim().toLowerCase();

    // Idempotency — check if name already exists
    try {
        const existing = await pool.query(
            "SELECT * FROM profiles WHERE name = $1",
            [cleanName]
        );

        if (existing.rows.length > 0) {
            return res.status(200).json({
                status: "success",
                message: "Profile already exists",
                data: existing.rows[0],
            });
        }
    } catch (dbErr) {
        console.error("DB error:", dbErr.message);
        return res.status(500).json({
            status: "error",
            message: "Internal server error",
        });
    }

    // Fetch from external APIs
    let external;
    try {
        external = await fetchExternal(cleanName);
    } catch (err) {
        if (err.code === 502) {
            return res.status(502).json({
                status: "error",
                message: `${err.api} returned an invalid response`,
            });
        }
        console.error("External API error:", err.message);
        return res.status(502).json({
            status: "error",
            message: "Upstream API error",
        });
    }

    // Store in DB
    try {
        const id = uuidv7();
        const result = await pool.query(
            `INSERT INTO profiles 
        (id, name, gender, gender_probability, sample_size, age, age_group, country_id, country_probability, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())
       RETURNING *`,
            [
                id,
                cleanName,
                external.gender,
                external.gender_probability,
                external.sample_size,
                external.age,
                external.age_group,
                external.country_id,
                external.country_probability,
            ]
        );

        return res.status(201).json({
            status: "success",
            data: result.rows[0],
        });
    } catch (dbErr) {
        console.error("DB insert error:", dbErr.message);
        return res.status(500).json({
            status: "error",
            message: "Internal server error",
        });
    }
});

// --- GET /api/profiles ---
router.get("/profiles", async (req, res) => {
    const { gender, country_id, age_group } = req.query;

    let query = "SELECT id, name, gender, age, age_group, country_id FROM profiles WHERE 1=1";
    const params = [];
    let i = 1;

    if (gender) {
        query += ` AND LOWER(gender) = LOWER($${i++})`;
        params.push(gender);
    }

    if (country_id) {
        query += ` AND LOWER(country_id) = LOWER($${i++})`;
        params.push(country_id);
    }

    if (age_group) {
        query += ` AND LOWER(age_group) = LOWER($${i++})`;
        params.push(age_group);
    }

    try {
        const result = await pool.query(query, params);
        return res.status(200).json({
            status: "success",
            count: result.rows.length,
            data: result.rows,
        });
    } catch (dbErr) {
        console.error("DB error:", dbErr.message);
        return res.status(500).json({
            status: "error",
            message: "Internal server error",
        });
    }
});

// --- GET /api/profiles/:id ---
router.get("/profiles/:id", async (req, res) => {
    const { id } = req.params;

    try {
        const result = await pool.query(
            "SELECT * FROM profiles WHERE id = $1",
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                status: "error",
                message: "Profile not found",
            });
        }

        return res.status(200).json({
            status: "success",
            data: result.rows[0],
        });
    } catch (dbErr) {
        console.error("DB error:", dbErr.message);
        return res.status(500).json({
            status: "error",
            message: "Internal server error",
        });
    }
});

// --- DELETE /api/profiles/:id ---
router.delete("/profiles/:id", async (req, res) => {
    const { id } = req.params;

    try {
        const result = await pool.query(
            "DELETE FROM profiles WHERE id = $1 RETURNING id",
            [id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({
                status: "error",
                message: "Profile not found",
            });
        }

        return res.status(204).send();
    } catch (dbErr) {
        console.error("DB error:", dbErr.message);
        return res.status(500).json({
            status: "error",
            message: "Internal server error",
        });
    }
});

module.exports = router;