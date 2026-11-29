const API_URL = "/api";
const TOKEN_NAME = "token";

let categories = [];
let products = [];
let orders = [];

const loginBox = document.getElementById("loginBox");
const dashboard = document.getElementById("dashboard");
const loginForm = document.getElementById("loginForm");
const loginMsg = document.getElementById("loginMsg");
const adminInfo = document.getElementById("adminInfo");
const notifyEl = document.getElementById("notify");

function getToken() {
  return localStorage.getItem(TOKEN_NAME) || "";
}

function showNotify(msg, isError = false) {
  notifyEl.textContent = msg;
  notifyEl.className = isError ? "notify error" : "notify";
  setTimeout(() => {
    notifyEl.className = "notify hidden";
  }, 3000);
}

function escapeText(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatMoney(val) {
  const n = Number(val);
  if (Number.isNaN(n)) return "0 VND";
  return n.toLocaleString("en-US") + " VND";
}

function pickId(obj, keys) {
  for (const k of keys) {
    if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k];
  }
  return "";
}

async function callApi(path, method = "GET", body = null, needAuth = true) {
  const headers = { "Content-Type": "application/json" };
  const token = getToken();
  if (needAuth && token) {
    headers["Authorization"] = "Bearer " + token;
  }

  const res = await fetch(API_URL + path, {
    method,
    headers,
    body: body ? JSON.stringify(body) : null,
  });

  const data = await res.json().catch(() => ({
    success: false,
    message: "Failed to parse server response",
    data: null,
  }));

  if (res.status === 401 || res.status === 403) {
    localStorage.removeItem(TOKEN_NAME);
    dashboard.classList.add("hidden");
    loginBox.classList.remove("hidden");
    loginMsg.textContent = data.message || "Admin access is required.";
    throw new Error(data.message || "Unauthorized");
  }

  if (!res.ok || data.success === false) {
    throw new Error(data.message || "Request failed");
  }

  return data;
}

// Switch tabs
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".panel").forEach((p) => p.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(btn.dataset.tab).classList.add("active");
  });
});

// Login
loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginMsg.textContent = "";

  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;

  try {
    const res = await callApi("/auth/login", "POST", { email, password }, false);
    const token = res.data?.token || res.token;
    const user = res.data?.user || res.data;

    if (!token) {
      loginMsg.textContent = "No auth token returned.";
      return;
    }

    if (user?.role && user.role !== "admin") {
      loginMsg.textContent = "This account is not an admin.";
      return;
    }

    localStorage.setItem(TOKEN_NAME, token);
    await checkAdmin();
  } catch (err) {
    loginMsg.textContent = err.message;
  }
});

// Logout
document.getElementById("logoutBtn").addEventListener("click", () => {
  localStorage.removeItem(TOKEN_NAME);
  dashboard.classList.add("hidden");
  loginBox.classList.remove("hidden");
  loginMsg.textContent = "";
});

async function checkAdmin() {
  if (!getToken()) {
    dashboard.classList.add("hidden");
    loginBox.classList.remove("hidden");
    return;
  }

  try {
    const res = await callApi("/auth/me");
    const user = res.data?.user || res.data;
    if (!user || user.role !== "admin") {
      localStorage.removeItem(TOKEN_NAME);
      dashboard.classList.add("hidden");
      loginBox.classList.remove("hidden");
      loginMsg.textContent = "Admin permission required.";
      return;
    }

    adminInfo.textContent = "Signed in as: " + (user.email || user.full_name || "Admin");
    loginBox.classList.add("hidden");
    dashboard.classList.remove("hidden");

    await loadCategories();
    await loadProducts();
    await loadOrders();
  } catch (err) {
    // 401/403 already handled in callApi
  }
}

// --- CATEGORIES ---
const categoryForm = document.getElementById("categoryForm");
const categoryIdInput = document.getElementById("categoryId");
const categoryNameInput = document.getElementById("categoryName");
const categoryDescInput = document.getElementById("categoryDesc");
const cancelCategoryBtn = document.getElementById("cancelCategoryBtn");

function fillCategorySelect() {
  const select = document.getElementById("productCategory");
  select.innerHTML = '<option value="">-- Select category --</option>';
  categories.forEach((c) => {
    const id = pickId(c, ["category_id", "id"]);
    const name = c.category_name || c.name || "Category";
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = name;
    select.appendChild(opt);
  });
}

function renderCategories() {
  fillCategorySelect();
  const tbody = document.getElementById("categoryList");
  if (!categories.length) {
    tbody.innerHTML = '<tr><td colspan="4">No categories found</td></tr>';
    return;
  }

  tbody.innerHTML = categories
    .map((c) => {
      const id = pickId(c, ["category_id", "id"]);
      return `
        <tr>
          <td>${escapeText(id)}</td>
          <td>${escapeText(c.category_name || c.name || "")}</td>
          <td>${escapeText(c.description || "")}</td>
          <td>
            <button type="button" class="btn-light btn-sm" onclick="editCategory('${escapeText(id)}')">Edit</button>
            <button type="button" class="btn-danger btn-sm" onclick="deleteCategory('${escapeText(id)}')">Delete</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadCategories() {
  try {
    const res = await callApi("/categories", "GET", null, false);
    categories = Array.isArray(res.data) ? res.data : res.data?.categories || [];
    renderCategories();
  } catch (err) {
    showNotify(err.message, true);
  }
}

function resetCategoryForm() {
  categoryForm.reset();
  categoryIdInput.value = "";
  document.getElementById("categoryFormTitle").textContent = "Add Category";
  cancelCategoryBtn.classList.add("hidden");
}

cancelCategoryBtn.addEventListener("click", resetCategoryForm);

window.editCategory = function (id) {
  const cat = categories.find((c) => String(pickId(c, ["category_id", "id"])) === String(id));
  if (!cat) return;
  categoryIdInput.value = id;
  categoryNameInput.value = cat.category_name || cat.name || "";
  categoryDescInput.value = cat.description || "";
  document.getElementById("categoryFormTitle").textContent = "Edit Category #" + id;
  cancelCategoryBtn.classList.remove("hidden");
};

window.deleteCategory = async function (id) {
  if (!confirm("Delete category #" + id + "?")) return;
  try {
    await callApi("/admin/categories/" + id, "DELETE");
    showNotify("Category deleted");
    await loadCategories();
    await loadProducts();
  } catch (err) {
    showNotify(err.message, true);
  }
};

categoryForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = categoryIdInput.value;
  const payload = {
    category_name: categoryNameInput.value.trim(),
    description: categoryDescInput.value.trim(),
  };

  try {
    if (id) {
      await callApi("/admin/categories/" + id, "PUT", payload);
      showNotify("Category updated");
    } else {
      await callApi("/admin/categories", "POST", payload);
      showNotify("Category added");
    }
    resetCategoryForm();
    await loadCategories();
  } catch (err) {
    showNotify(err.message, true);
  }
});

document.getElementById("reloadCategoriesBtn").addEventListener("click", loadCategories);

// --- PRODUCTS ---
const productForm = document.getElementById("productForm");
const productIdInput = document.getElementById("productId");
const productNameInput = document.getElementById("productName");
const productCategoryInput = document.getElementById("productCategory");
const productPriceInput = document.getElementById("productPrice");
const productImageInput = document.getElementById("productImage");
const productDescInput = document.getElementById("productDesc");
const cancelProductBtn = document.getElementById("cancelProductBtn");

function getCategoryName(product) {
  if (product.category_name) return product.category_name;
  const found = categories.find(
    (c) => String(pickId(c, ["category_id", "id"])) === String(product.category_id)
  );
  return found ? found.category_name || found.name : product.category_id || "";
}

function renderProducts() {
  const tbody = document.getElementById("productList");
  if (!products.length) {
    tbody.innerHTML = '<tr><td colspan="5">No products found</td></tr>';
    return;
  }

  tbody.innerHTML = products
    .map((p) => {
      const id = pickId(p, ["product_id", "id"]);
      return `
        <tr>
          <td>${escapeText(id)}</td>
          <td>${escapeText(p.product_name || p.name || "")}</td>
          <td>${escapeText(getCategoryName(p))}</td>
          <td>${escapeText(formatMoney(p.price))}</td>
          <td>
            <button type="button" class="btn-light btn-sm" onclick="editProduct('${escapeText(id)}')">Edit</button>
            <button type="button" class="btn-danger btn-sm" onclick="deleteProduct('${escapeText(id)}')">Delete</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadProducts() {
  try {
    const res = await callApi("/admin/products");
    products = Array.isArray(res.data) ? res.data : res.data?.products || [];
    renderProducts();
  } catch (err) {
    showNotify(err.message, true);
  }
}

function resetProductForm() {
  productForm.reset();
  productIdInput.value = "";
  document.getElementById("productFormTitle").textContent = "Add Product";
  cancelProductBtn.classList.add("hidden");
}

cancelProductBtn.addEventListener("click", resetProductForm);

window.editProduct = function (id) {
  const p = products.find((item) => String(pickId(item, ["product_id", "id"])) === String(id));
  if (!p) return;
  productIdInput.value = id;
  productNameInput.value = p.product_name || p.name || "";
  productCategoryInput.value = p.category_id ?? "";
  productPriceInput.value = p.price ?? "";
  productImageInput.value = p.image || "";
  productDescInput.value = p.description || "";
  document.getElementById("productFormTitle").textContent = "Edit Product #" + id;
  cancelProductBtn.classList.remove("hidden");
};

window.deleteProduct = async function (id) {
  if (!confirm("Delete product #" + id + "?")) return;
  try {
    await callApi("/admin/products/" + id, "DELETE");
    showNotify("Product deleted");
    await loadProducts();
  } catch (err) {
    showNotify(err.message, true);
  }
};

productForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = productIdInput.value;
  const payload = {
    product_name: productNameInput.value.trim(),
    category_id: Number(productCategoryInput.value),
    price: Number(productPriceInput.value),
    image: productImageInput.value.trim(),
    description: productDescInput.value.trim(),
  };

  try {
    if (id) {
      await callApi("/admin/products/" + id, "PUT", payload);
      showNotify("Product updated");
    } else {
      await callApi("/admin/products", "POST", payload);
      showNotify("Product added");
    }
    resetProductForm();
    await loadProducts();
  } catch (err) {
    showNotify(err.message, true);
  }
});

document.getElementById("reloadProductsBtn").addEventListener("click", loadProducts);

// --- ORDERS ---
const statusFilter = document.getElementById("statusFilter");
const statuses = ["pending", "confirmed", "shipping", "completed", "cancelled"];

function renderOrders() {
  const tbody = document.getElementById("orderList");
  const filter = statusFilter.value;
  const list = filter
    ? orders.filter((o) => String(o.order_status || o.status || "") === filter)
    : orders;

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="5">No orders found</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((o) => {
      const id = pickId(o, ["order_id", "id"]);
      const current = o.order_status || o.status || "pending";
      const opts = statuses
        .map((s) => `<option value="${s}" ${s === current ? "selected" : ""}>${s}</option>`)
        .join("");

      return `
        <tr>
          <td>${escapeText(id)}</td>
          <td>${escapeText(o.customer_name || o.full_name || "Guest")}</td>
          <td>${escapeText(formatMoney(o.total_amount ?? o.total))}</td>
          <td>${escapeText(current)}</td>
          <td>
            <select id="st-${escapeText(id)}">${opts}</select>
            <button type="button" class="btn-sm" onclick="changeOrderStatus('${escapeText(id)}')">Save</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadOrders() {
  try {
    const res = await callApi("/admin/orders");
    orders = Array.isArray(res.data) ? res.data : res.data?.orders || [];
    renderOrders();
  } catch (err) {
    showNotify(err.message, true);
  }
}

window.changeOrderStatus = async function (id) {
  const sel = document.getElementById("st-" + id);
  if (!sel) return;
  const val = sel.value;

  try {
    await callApi("/admin/orders/" + id + "/status", "PUT", {
      order_status: val,
      status: val,
    });
    showNotify("Order #" + id + " status updated");
    await loadOrders();
  } catch (err) {
    showNotify(err.message, true);
  }
};

statusFilter.addEventListener("change", renderOrders);
document.getElementById("reloadOrdersBtn").addEventListener("click", loadOrders);

checkAdmin();