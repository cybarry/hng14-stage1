const express = require("express");
const cors = require("cors");
require("dotenv").config();
const { createTable } = require("./db");
const routes = require("./routes");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors({ origin: "*" }));
app.use(express.json());

// Health check
app.get("/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

app.use("/api", routes);

// 404
app.use((req, res) => {
    res.status(404).json({ status: "error", message: "Route not found" });
});

// Start
createTable().then(() => {
    app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
});