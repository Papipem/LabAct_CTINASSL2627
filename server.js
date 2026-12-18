const express = require("express");
const session = require("express-session");
const mysql = require("mysql2/promise");
const bcrypt = require("bcryptjs");
const path = require("path");

const app = express();
const port = Number(process.env.PORT || 3000);

app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static(path.join(__dirname, "assets")));
app.use(
  session({
    secret: process.env.SESSION_SECRET || "stokko-development-session-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "lax",
      secure: false
    }
  })
);

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-within-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

let db;

async function initializeDatabase() {
  const adminConnection = await mysql.createConnection({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    multipleStatements: true
  });

  await adminConnection.query("CREATE DATABASE IF NOT EXISTS `stokko_db`");
  await adminConnection.end();

  db = await mysql.createPool({
    host: process.env.DB_HOST || "localhost",
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: "stokko_db",
    charset: "utf8mb4",
    waitForConnections: true,
    connectionLimit: 10
  });

  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      id INT AUTO_INCREMENT PRIMARY KEY,
      name VARCHAR(100) NOT NULL,
      email VARCHAR(100) NOT NULL UNIQUE,
      password VARCHAR(255) NOT NULL,
      role VARCHAR(20) DEFAULT 'admin',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await db.query(`
    CREATE TABLE IF NOT EXISTS products (
      id INT AUTO_INCREMENT PRIMARY KEY,
      product_name VARCHAR(150) NOT NULL,
      sku VARCHAR(60) NOT NULL UNIQUE,
      category VARCHAR(100) NOT NULL,
      quantity INT NOT NULL DEFAULT 0,
      price DECIMAL(10,2) NOT NULL DEFAULT 0,
      supplier VARCHAR(150),
      image_url VARCHAR(255),
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
  `);
  const [imageColumns] = await db.query("SHOW COLUMNS FROM products LIKE 'image_url'");
  if (imageColumns.length === 0) {
    await db.query("ALTER TABLE products ADD COLUMN image_url VARCHAR(255)");
  }

  const [users] = await db.query("SELECT id FROM users WHERE email = ?", ["admin@stokko.com"]);
  if (users.length === 0) {
    const password = await bcrypt.hash("admin123", 10);
    await db.query(
      "INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')",
      ["Administrator", "admin@stokko.com", password]
    );
  }

  const catalog = [
      ["AMD Ryzen 7 7700X", "CPU-RYZ7700X", "CPU", 18, 16995.00, "AMD Philippines", "/cpu.svg"],
      ["Intel Core i5-14400F", "CPU-I514400F", "CPU", 12, 12995.00, "Intel Philippines", "/cpu.svg"],
      ["NVIDIA GeForce RTX 4060 8GB", "GPU-RTX4060", "Graphics Card", 8, 19995.00, "NVIDIA Authorized", "/gpu.svg"],
      ["AMD Radeon RX 7600 8GB", "GPU-RX7600", "Graphics Card", 10, 16995.00, "PC Partner", "/gpu.svg"],
      ["ASUS TUF B650M-PLUS", "MB-B650MPLUS", "Motherboard", 15, 10995.00, "ASUS Republic of Gamers", "/motherboard.svg"],
      ["MSI B760M PRO DDR5", "MB-B760MPRO", "Motherboard", 9, 8995.00, "MSI Philippines", "/motherboard.svg"],
      ["Corsair Vengeance DDR5 32GB", "RAM-CV32GDDR5", "Memory", 24, 6495.00, "Corsair", "/ram.svg"],
      ["Kingston Fury Beast DDR5 16GB", "RAM-KF16GDDR5", "Memory", 20, 3495.00, "Kingston", "/ram.svg"],
      ["Samsung 990 EVO 1TB NVMe SSD", "SSD-990EVO1T", "Storage", 14, 5995.00, "Samsung", "/storage.svg"],
      ["WD Black SN770 500GB NVMe SSD", "SSD-SN770500", "Storage", 16, 3995.00, "Western Digital", "/storage.svg"],
      ["Corsair RM750e 750W PSU", "PSU-RM750E", "Power Supply", 11, 7495.00, "Corsair", "/psu.svg"],
      ["NZXT H5 Flow Mid-Tower Case", "CASE-H5FLOW", "PC Case", 7, 4995.00, "NZXT", "/case.svg"],
      ["DeepCool AK400 CPU Cooler", "COOL-AK400", "Cooling", 6, 2295.00, "DeepCool", "/cooler.svg"]
  ];

  for (const [name, sku, category, quantity, price, supplier, imageUrl] of catalog) {
    await db.query(
      `INSERT IGNORE INTO products
       (product_name, sku, category, quantity, price, supplier, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [name, sku, category, quantity, price, supplier, imageUrl]
    );
  }
}

function requireLogin(req, res, next) {
  if (!req.session.userId) {
    return res.redirect("/login.js");
  }
  next();
}

function clean(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

app.get(["/", "/index.js"], requireLogin, async (req, res, next) => {
  try {
    const [[totalProducts]] = await db.query("SELECT COUNT(*) AS count FROM products");
    const [[totalStock]] = await db.query("SELECT COALESCE(SUM(quantity), 0) AS total FROM products");
    const [[lowStock]] = await db.query("SELECT COUNT(*) AS count FROM products WHERE quantity <= 10");
    const [[totalValue]] = await db.query("SELECT COALESCE(SUM(quantity * price), 0) AS total FROM products");
    const [recentProducts] = await db.query("SELECT * FROM products ORDER BY id DESC LIMIT 5");

    res.render("index", {
      userName: req.session.userName,
      totalProducts: totalProducts.count,
      totalStock: totalStock.total,
      lowStock: lowStock.count,
      totalValue: totalValue.total,
      recentProducts,
      clean
    });
  } catch (error) {
    next(error);
  }
});

app.get(["/login", "/login.js"], (req, res) => {
  if (req.session.userId) return res.redirect("/index.js");
  res.render("login", { error: req.query.error ? "Invalid email or password." : "" });
});

app.post(["/login", "/login.js"], async (req, res, next) => {
  try {
    const email = String(req.body.email || "").trim();
    const password = String(req.body.password || "");
    const [users] = await db.query("SELECT * FROM users WHERE email = ?", [email]);
    const user = users[0];

    if (!user || !(await bcrypt.compare(password, user.password))) {
      if (req.is("application/json")) {
        return res.status(401).json({ success: false, message: "Invalid email or password." });
      }
      return res.render("login", { error: "Invalid email or password." });
    }

    req.session.regenerate((error) => {
      if (error) return next(error);
      req.session.userId = user.id;
      req.session.userName = user.name;
      req.session.role = user.role;
      if (req.is("application/json")) {
        return req.session.save((saveError) => {
          if (saveError) return next(saveError);
          res.json({
            success: true,
            message: "Login successful.",
            user: { id: user.id, name: user.name, email: user.email, role: user.role }
          });
        });
      }
      res.redirect("/index.js");
    });
  } catch (error) {
    next(error);
  }
});

app.get(["/logout", "/logout.js"], (req, res) => {
  req.session.destroy(() => res.redirect("/login.js"));
});

app.get("/api/status", (req, res) => {
  res.json({
    authenticated: Boolean(req.session.userId),
    user: req.session.userId
      ? { id: req.session.userId, name: req.session.userName, role: req.session.role }
      : null
  });
});

app.post("/api/logout", (req, res) => {
  req.session.destroy((error) => {
    if (error) return res.status(500).json({ success: false, message: "Logout failed." });
    res.json({ success: true, message: "Logout successful." });
  });
});

app.get(["/products", "/products.js"], requireLogin, async (req, res, next) => {
  try {
    const search = String(req.query.search || "").trim();
    let products;

    if (search) {
      const keyword = `%${search}%`;
      [products] = await db.query(
        `SELECT * FROM products
         WHERE product_name LIKE ? OR sku LIKE ? OR category LIKE ?
         ORDER BY id DESC`,
        [keyword, keyword, keyword]
      );
    } else {
      [products] = await db.query("SELECT * FROM products ORDER BY id DESC");
    }

    res.render("products", { products, search, success: req.query.success, error: req.query.error, clean });
  } catch (error) {
    next(error);
  }
});

app.get(["/add_product", "/add_product.js"], requireLogin, (req, res) => {
  res.render("add_product", { message: "", messageType: "", form: {}, clean });
});

app.post(["/add_product", "/add_product.js"], requireLogin, async (req, res, next) => {
  try {
    const form = {
      product_name: String(req.body.product_name || "").trim(),
      sku: String(req.body.sku || "").trim(),
      category: String(req.body.category || "").trim(),
      quantity: req.body.quantity,
      price: req.body.price,
      supplier: String(req.body.supplier || "").trim(),
      image_url: String(req.body.image_url || "").trim()
    };
    const quantity = Number(form.quantity);
    const price = Number(form.price);

    if (!form.product_name || !form.sku || !form.category ||
        !Number.isInteger(quantity) || quantity < 0 ||
        !Number.isFinite(price) || price < 0) {
      return res.render("add_product", {
        message: "Please enter valid product information.",
        messageType: "error",
        form,
        clean
      });
    }

    await db.query(
      `INSERT INTO products
       (product_name, sku, category, quantity, price, supplier, image_url)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [form.product_name, form.sku, form.category, quantity, price, form.supplier, form.image_url]
    );
    res.redirect("/products.js?success=added");
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.render("add_product", {
        message: "That SKU already exists.",
        messageType: "error",
        form: req.body,
        clean
      });
    }
    next(error);
  }
});

app.get(["/edit_product", "/edit_product.js"], requireLogin, async (req, res, next) => {
  try {
    const id = Number(req.query.id);
    if (!Number.isInteger(id) || id < 1) return res.redirect("/products.js");
    const [rows] = await db.query("SELECT * FROM products WHERE id = ?", [id]);
    if (!rows[0]) return res.redirect("/products.js");
    res.render("edit_product", { id, product: rows[0], message: "", clean });
  } catch (error) {
    next(error);
  }
});

app.post(["/edit_product", "/edit_product.js"], requireLogin, async (req, res, next) => {
  try {
    const id = Number(req.query.id);
    if (!Number.isInteger(id) || id < 1) return res.redirect("/products.js");

    const form = {
      product_name: String(req.body.product_name || "").trim(),
      sku: String(req.body.sku || "").trim(),
      category: String(req.body.category || "").trim(),
      quantity: req.body.quantity,
      price: req.body.price,
      supplier: String(req.body.supplier || "").trim(),
      image_url: String(req.body.image_url || "").trim()
    };
    const quantity = Number(form.quantity);
    const price = Number(form.price);

    if (!form.product_name || !form.sku || !form.category ||
        !Number.isInteger(quantity) || quantity < 0 ||
        !Number.isFinite(price) || price < 0) {
      return res.render("edit_product", {
        id,
        product: form,
        message: "Please enter valid product information.",
        clean
      });
    }

    await db.query(
      `UPDATE products
       SET product_name = ?, sku = ?, category = ?, quantity = ?, price = ?, supplier = ?, image_url = ?
       WHERE id = ?`,
      [form.product_name, form.sku, form.category, quantity, price, form.supplier, form.image_url, id]
    );
    res.redirect("/products.js?success=updated");
  } catch (error) {
    if (error.code === "ER_DUP_ENTRY") {
      return res.render("edit_product", {
        id: Number(req.query.id),
        product: req.body,
        message: "That SKU already exists.",
        clean
      });
    }
    next(error);
  }
});

app.post(["/delete_product", "/delete_product.js"], requireLogin, async (req, res, next) => {
  try {
    const id = Number(req.body.id);
    if (!Number.isInteger(id) || id < 1) return res.redirect("/products.js");
    await db.query("DELETE FROM products WHERE id = ?", [id]);
    res.redirect("/products.js?success=deleted");
  } catch (error) {
    next(error);
  }
});

app.use((error, req, res, next) => {
  console.error(error);
  res.status(500).send("The server could not complete the request.");
});

initializeDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`Stokko is running at http://localhost:${port}`);
    });
  })
  .catch((error) => {
    console.error("Database initialization failed:", error.message);
    process.exit(1);
  });
