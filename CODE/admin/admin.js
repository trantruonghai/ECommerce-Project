const API_URL = "/api";
const TOKEN_NAME = "token";

let categories = [];
let products = [];
let orders = [];
let coupons = [];
let customers = [];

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
    const tab = btn.dataset.tab;
    document.getElementById(tab).classList.add("active");

    if (tab === "overview") loadDashboard();
    else if (tab === "products") loadProducts();
    else if (tab === "categories") loadCategories();
    else if (tab === "orders") loadOrders();
    else if (tab === "customers") loadCustomers();
    else if (tab === "coupons") loadCoupons();
    else if (tab === "reports") loadSalesReport();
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

    initReportDates();
    await Promise.all([
      loadDashboard(),
      loadCategories(),
      loadProducts(),
      loadOrders(),
      loadCustomers(),
      loadCoupons(),
      loadSalesReport(),
    ]);
  } catch (err) {
    // 401/403 already handled in callApi
  }
}

// --- DASHBOARD ---
const dashboardDays = document.getElementById("dashboardDays");

async function loadDashboard() {
  try {
    const days = dashboardDays.value || 7;
    const res = await callApi(`/admin/dashboard?days=${days}`);
    const d = res.data || {};
    document.getElementById("kpiTotalOrders").textContent = d.total_orders ?? 0;
    document.getElementById("kpiTotalRevenue").textContent = formatMoney(d.total_revenue ?? 0);
    document.getElementById("kpiTotalCustomers").textContent = d.total_customers ?? 0;
    document.getElementById("kpiTotalProducts").textContent = d.total_products ?? 0;

    const tbody = document.getElementById("dashboardDailyList");
    const rows = d.daily_revenue || [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="3">No revenue data for this period</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td>${escapeText(r.date)}</td>
          <td>${escapeText(r.order_count)}</td>
          <td>${escapeText(formatMoney(r.revenue))}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    showNotify(err.message, true);
  }
}

dashboardDays.addEventListener("change", loadDashboard);
document.getElementById("reloadDashboardBtn").addEventListener("click", loadDashboard);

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
    name: categoryNameInput.value.trim(),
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
const productImageFileInput = document.getElementById("productImageFile");
const productImagePreview = document.getElementById("productImagePreview");
const variantRowsEl = document.getElementById("variantRows");
const addVariantBtn = document.getElementById("addVariantBtn");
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

function getProductPrice(p) {
  const prices = (p.variants || []).map((v) => Number(v.price)).filter((n) => !isNaN(n));
  return prices.length ? Math.min(...prices) : p.price;
}

function updateImagePreview() {
  const url = productImageInput.value.trim();
  if (url) {
    productImagePreview.src = url;
    productImagePreview.classList.remove("hidden");
  } else {
    productImagePreview.removeAttribute("src");
    productImagePreview.classList.add("hidden");
  }
}

productImageInput.addEventListener("input", updateImagePreview);

productImageFileInput.addEventListener("change", async () => {
  const file = productImageFileInput.files[0];
  if (!file) return;
  if (!/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
    showNotify("Only JPG, PNG, WEBP or GIF images are allowed", true);
    productImageFileInput.value = "";
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    showNotify("Image is too large (max 5 MB)", true);
    productImageFileInput.value = "";
    return;
  }
  try {
    const res = await fetch(API_URL + "/admin/upload", {
      method: "POST",
      headers: { "Content-Type": file.type, Authorization: "Bearer " + getToken() },
      body: file,
    });
    const data = await res.json().catch(() => ({ message: "Failed to parse server response" }));
    if (!res.ok) throw new Error(data.message || "Upload failed");
    productImageInput.value = data.data.url;
    updateImagePreview();
    showNotify("Image uploaded");
  } catch (err) {
    showNotify(err.message, true);
  }
});

function addVariantRow(v = {}) {
  const row = document.createElement("div");
  row.className = "variant-row";
  if (v.id) row.dataset.id = v.id;
  row.innerHTML = `
    <input type="text" class="v-size" list="sizeOptions" placeholder="M" maxlength="10" required />
    <input type="text" class="v-color" list="colorOptions" placeholder="Black" maxlength="30" required />
    <input type="number" class="v-price" min="0" placeholder="189000" required />
    <input type="number" class="v-stock" min="0" placeholder="0" required />
    <button type="button" class="btn-danger btn-sm v-remove" title="Remove">&times;</button>
  `;
  row.querySelector(".v-size").value = v.size ?? "";
  row.querySelector(".v-color").value = v.color ?? "";
  row.querySelector(".v-price").value = v.price ?? "";
  row.querySelector(".v-stock").value = v.stock_quantity ?? 100;
  row.querySelector(".v-remove").addEventListener("click", () => removeVariantRow(row));
  variantRowsEl.appendChild(row);
}

async function removeVariantRow(row) {
  if (variantRowsEl.children.length <= 1) {
    showNotify("A product needs at least one size / color", true);
    return;
  }
  const variantId = row.dataset.id;
  if (variantId) {
    const productId = productIdInput.value;
    if (!confirm("Delete this size / color from the product?")) return;
    try {
      await callApi("/admin/products/" + productId + "/variants/" + variantId, "DELETE");
      showNotify("Size / color deleted");
      await loadProducts();
    } catch (err) {
      showNotify(err.message, true);
      return;
    }
  }
  row.remove();
}

function resetVariantRows(list) {
  variantRowsEl.innerHTML = "";
  if (list && list.length) list.forEach((v) => addVariantRow(v));
  else addVariantRow();
}

function readVariantRows() {
  return [...variantRowsEl.querySelectorAll(".variant-row")].map((row) => {
    const v = {
      size: row.querySelector(".v-size").value.trim(),
      color: row.querySelector(".v-color").value.trim(),
      price: Number(row.querySelector(".v-price").value),
      stock_quantity: Number(row.querySelector(".v-stock").value),
    };
    if (row.dataset.id) v.id = Number(row.dataset.id);
    return v;
  });
}

addVariantBtn.addEventListener("click", () => addVariantRow());
resetVariantRows();

function renderProducts() {
  const tbody = document.getElementById("productList");
  if (!products.length) {
    tbody.innerHTML = '<tr><td colspan="7">No products found</td></tr>';
    return;
  }

  tbody.innerHTML = products
    .map((p) => {
      const id = pickId(p, ["product_id", "id"]);
      return `
        <tr>
          <td>${escapeText(id)}</td>
          <td>${p.image_url ? `<img class="table-thumb" src="${escapeText(p.image_url)}" alt="" />` : "—"}</td>
          <td>${escapeText(p.product_name || p.name || "")}</td>
          <td>${escapeText(getCategoryName(p))}</td>
          <td class="variant-list">${
            (p.variants || []).length
              ? (p.variants || []).map((v) => escapeText(v.size + " / " + v.color + " (" + v.stock_quantity + ")")).join("<br>")
              : "—"
          }</td>
          <td>${escapeText(formatMoney(getProductPrice(p)))}</td>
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
  resetVariantRows();
  updateImagePreview();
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
  productImageInput.value = p.image_url || p.image || "";
  updateImagePreview();
  resetVariantRows(p.variants);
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
    await loadDashboard();
  } catch (err) {
    showNotify(err.message, true);
  }
};

productForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = productIdInput.value;
  const variants = readVariantRows();
  if (!variants.length) return showNotify("Add at least one size / color", true);
  const seen = new Set();
  for (const v of variants) {
    const key = v.size.toLowerCase() + "|" + v.color.toLowerCase();
    if (seen.has(key)) return showNotify("Duplicate size / color: " + v.size + " / " + v.color, true);
    seen.add(key);
  }

  const payload = {
    name: productNameInput.value.trim(),
    category_id: Number(productCategoryInput.value),
    image_url: productImageInput.value.trim(),
    description: productDescInput.value.trim(),
    variants,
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
    await loadDashboard();
  } catch (err) {
    showNotify(err.message, true);
  }
});

document.getElementById("reloadProductsBtn").addEventListener("click", loadProducts);

// --- ORDERS ---
const statusFilter = document.getElementById("statusFilter");
const orderSearch = document.getElementById("orderSearch");
const statuses = ["pending", "confirmed", "shipping", "completed", "cancelled"];

function renderOrders() {
  const tbody = document.getElementById("orderList");
  const filter = statusFilter.value;
  const q = (orderSearch?.value || "").trim().toLowerCase();

  const list = orders.filter((o) => {
    const matchStatus = !filter || String(o.order_status || o.status || "") === filter;
    const id = String(pickId(o, ["order_id", "id"])).toLowerCase();
    const name = String(o.customer_name || o.full_name || "").toLowerCase();
    const email = String(o.user_email || o.email || "").toLowerCase();
    const matchQuery = !q || id.includes(q) || name.includes(q) || email.includes(q);
    return matchStatus && matchQuery;
  });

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
    await loadDashboard();
  } catch (err) {
    showNotify(err.message, true);
  }
};

statusFilter.addEventListener("change", renderOrders);
if (orderSearch) orderSearch.addEventListener("input", renderOrders);
document.getElementById("reloadOrdersBtn").addEventListener("click", loadOrders);

// --- CUSTOMERS ---
const customerSearch = document.getElementById("customerSearch");

function renderCustomers() {
  const tbody = document.getElementById("customerList");
  if (!tbody) return;
  const q = (customerSearch?.value || "").trim().toLowerCase();

  const list = customers.filter((c) => {
    const name = String(c.full_name || c.name || "").toLowerCase();
    const email = String(c.email || "").toLowerCase();
    const phone = String(c.phone || "").toLowerCase();
    return !q || name.includes(q) || email.includes(q) || phone.includes(q);
  });

  if (!list.length) {
    tbody.innerHTML = '<tr><td colspan="6">No customers found</td></tr>';
    return;
  }

  tbody.innerHTML = list
    .map((c) => {
      const status = c.is_active === false ? "Inactive" : "Active";
      return `
        <tr>
          <td>${escapeText(c.id)}</td>
          <td>${escapeText(c.full_name || c.name || "—")}</td>
          <td>${escapeText(c.email || "—")}</td>
          <td>${escapeText(c.phone || "—")}</td>
          <td>${escapeText(c.role || "customer")}</td>
          <td>${escapeText(status)}</td>
        </tr>
      `;
    })
    .join("");
}

async function loadCustomers() {
  try {
    const res = await callApi("/admin/customers");
    customers = Array.isArray(res.data) ? res.data : res.data?.customers || [];
    renderCustomers();
  } catch (err) {
    showNotify(err.message, true);
  }
}

if (customerSearch) customerSearch.addEventListener("input", renderCustomers);
const reloadCustomersBtn = document.getElementById("reloadCustomersBtn");
if (reloadCustomersBtn) reloadCustomersBtn.addEventListener("click", loadCustomers);

// --- COUPONS ---
const couponForm = document.getElementById("couponForm");
const couponIdInput = document.getElementById("couponId");
const couponCodeInput = document.getElementById("couponCode");
const couponTypeInput = document.getElementById("couponType");
const couponValueInput = document.getElementById("couponValue");
const couponMinOrderInput = document.getElementById("couponMinOrder");
const couponMaxUsesInput = document.getElementById("couponMaxUses");
const couponStartsAtInput = document.getElementById("couponStartsAt");
const couponExpiresAtInput = document.getElementById("couponExpiresAt");
const cancelCouponBtn = document.getElementById("cancelCouponBtn");

function renderCoupons() {
  const tbody = document.getElementById("couponList");
  if (!coupons.length) {
    tbody.innerHTML = '<tr><td colspan="8">No coupons found</td></tr>';
    return;
  }

  tbody.innerHTML = coupons
    .map((c) => {
      const discountLabel =
        c.discount_type === "percent"
          ? `${c.discount_value}%`
          : formatMoney(c.discount_value);
      const expires = c.expires_at ? String(c.expires_at).slice(0, 10) : "—";
      const statusLabel = c.is_active ? "Active" : "Inactive";
      const toggleLabel = c.is_active ? "Disable" : "Enable";

      return `
        <tr>
          <td>${escapeText(c.id)}</td>
          <td><strong>${escapeText(c.code)}</strong></td>
          <td>${escapeText(discountLabel)}</td>
          <td>${escapeText(formatMoney(c.min_order_value || 0))}</td>
          <td>${escapeText(c.max_uses ?? "∞")}</td>
          <td>${escapeText(expires)}</td>
          <td>${escapeText(statusLabel)}</td>
          <td>
            <button type="button" class="btn-light btn-sm" onclick="editCoupon('${escapeText(c.id)}')">Edit</button>
            <button type="button" class="${c.is_active ? "btn-danger" : "btn-light"} btn-sm" onclick="toggleCoupon('${escapeText(c.id)}')">${toggleLabel}</button>
          </td>
        </tr>
      `;
    })
    .join("");
}

async function loadCoupons() {
  try {
    const res = await callApi("/admin/coupons");
    coupons = Array.isArray(res.data) ? res.data : [];
    renderCoupons();
  } catch (err) {
    showNotify(err.message, true);
  }
}

function resetCouponForm() {
  couponForm.reset();
  couponIdInput.value = "";
  couponMinOrderInput.value = "0";
  document.getElementById("couponFormTitle").textContent = "Add Coupon";
  cancelCouponBtn.classList.add("hidden");
}

cancelCouponBtn.addEventListener("click", resetCouponForm);

window.editCoupon = function (id) {
  const c = coupons.find((item) => String(item.id) === String(id));
  if (!c) return;
  couponIdInput.value = c.id;
  couponCodeInput.value = c.code || "";
  couponTypeInput.value = c.discount_type || "percent";
  couponValueInput.value = c.discount_value ?? "";
  couponMinOrderInput.value = c.min_order_value ?? 0;
  couponMaxUsesInput.value = c.max_uses ?? "";
  couponStartsAtInput.value = c.starts_at ? String(c.starts_at).slice(0, 10) : "";
  couponExpiresAtInput.value = c.expires_at ? String(c.expires_at).slice(0, 10) : "";
  document.getElementById("couponFormTitle").textContent = "Edit Coupon #" + c.id;
  cancelCouponBtn.classList.remove("hidden");
};

window.toggleCoupon = async function (id) {
  try {
    await callApi("/admin/coupons/" + id + "/toggle", "PATCH");
    showNotify("Coupon status updated");
    await loadCoupons();
  } catch (err) {
    showNotify(err.message, true);
  }
};

couponForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const id = couponIdInput.value;
  const payload = {
    code: couponCodeInput.value.trim().toUpperCase(),
    discount_type: couponTypeInput.value,
    discount_value: Number(couponValueInput.value),
    min_order_value: Number(couponMinOrderInput.value || 0),
    max_uses: couponMaxUsesInput.value ? Number(couponMaxUsesInput.value) : null,
    starts_at: couponStartsAtInput.value || null,
    expires_at: couponExpiresAtInput.value || null,
  };

  try {
    if (id) {
      await callApi("/admin/coupons/" + id, "PUT", payload);
      showNotify("Coupon updated");
    } else {
      await callApi("/admin/coupons", "POST", payload);
      showNotify("Coupon created");
    }
    resetCouponForm();
    await loadCoupons();
  } catch (err) {
    showNotify(err.message, true);
  }
});

document.getElementById("reloadCouponsBtn").addEventListener("click", loadCoupons);

// --- REPORTS ---
const reportFromInput = document.getElementById("reportFrom");
const reportToInput = document.getElementById("reportTo");

function initReportDates() {
  const today = new Date();
  const past = new Date();
  past.setDate(today.getDate() - 30);
  const fmt = (d) => d.toISOString().slice(0, 10);
  if (!reportFromInput.value) reportFromInput.value = fmt(past);
  if (!reportToInput.value) reportToInput.value = fmt(today);
}

async function loadSalesReport() {
  const from = reportFromInput.value;
  const to = reportToInput.value;
  if (!from || !to) {
    showNotify("Please select both from and to dates", true);
    return;
  }

  try {
    const res = await callApi(`/admin/reports/sales?from=${from}&to=${to}`);
    const d = res.data || {};
    const statusMap = d.orders_by_status || {};

    const statusContainer = document.getElementById("reportStatusSummary");
    statusContainer.innerHTML = statuses
      .map(
        (s) => `
        <div class="card">
          <small>${escapeText(s)}</small>
          <h3>${escapeText(statusMap[s] || 0)}</h3>
        </div>`
      )
      .join("");

    const tbody = document.getElementById("reportDailyList");
    const rows = d.daily_sales || [];
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="3">No sales data in selected range</td></tr>';
      return;
    }
    tbody.innerHTML = rows
      .map(
        (r) => `
        <tr>
          <td>${escapeText(r.date)}</td>
          <td>${escapeText(r.order_count)}</td>
          <td>${escapeText(formatMoney(r.revenue))}</td>
        </tr>`
      )
      .join("");
  } catch (err) {
    showNotify(err.message, true);
  }
}

document.getElementById("loadReportBtn").addEventListener("click", loadSalesReport);

checkAdmin();