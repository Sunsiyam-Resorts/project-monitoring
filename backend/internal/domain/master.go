package domain

import (
	"slices"
	"strings"
)

var masterKinds = []string{"companies", "projects", "budgets", "suppliers", "currencies"}

// masterList returns s[kind] as records.
func masterList(s *State, kind string) []any {
	var out []any
	add := func(n int, at func(int) any) {
		out = make([]any, n)
		for i := range out {
			out[i] = at(i)
		}
	}
	switch kind {
	case "companies":
		add(len(s.Companies), func(i int) any { return s.Companies[i] })
	case "projects":
		add(len(s.Projects), func(i int) any { return s.Projects[i] })
	case "budgets":
		add(len(s.Budgets), func(i int) any { return s.Budgets[i] })
	case "suppliers":
		add(len(s.Suppliers), func(i int) any { return s.Suppliers[i] })
	case "currencies":
		add(len(s.Currencies), func(i int) any { return s.Currencies[i] })
	}
	return out
}

// putMaster stores rec as s[kind][index], or appends it when index is -1.
func putMaster(s *State, kind string, index int, rec map[string]any) {
	switch kind {
	case "companies":
		s.Companies = put(s.Companies, index, decodeRecord[Company](rec))
	case "projects":
		s.Projects = put(s.Projects, index, decodeRecord[Project](rec))
	case "budgets":
		s.Budgets = put(s.Budgets, index, decodeRecord[Budget](rec))
	case "suppliers":
		s.Suppliers = put(s.Suppliers, index, decodeRecord[Supplier](rec))
	case "currencies":
		s.Currencies = put(s.Currencies, index, decodeRecord[Currency](rec))
	}
}

func put[T any](list []*T, index int, x *T) []*T {
	if index < 0 {
		return append(list, x)
	}
	list[index] = x
	return list
}

func member(m map[string]any, key string) any {
	if x, ok := m[key]; ok {
		return x
	}
	return Undefined
}

func isUpperAlnum(c byte) bool { return isUpperASCII(c) || isDigit(c) }

// saveMaster is master.save: companies, projects, budgets (with revisions), suppliers and
// currencies. The record is stored as sent, apart from the members the rules normalise.
func (r *Rules) saveMaster(s *State, u *User, d any, now int64) (entity, company, detail any) {
	need(isFinanceAdmin(u), "Finance or Admin required")
	kind, _ := get(d, "kind").(string)
	need(isString(get(d, "kind")) && slices.Contains(masterKinds, kind), "Invalid master type")
	need(slices.Contains(masterKindsOf(u), kind), "Finance can change suppliers only; other master data is Admin's")
	record := cloneDyn(get(d, "record"))
	need(text(get(record, "name")) != "", "Name required")
	rec := record.(map[string]any) // only an object can have a name
	list := masterList(s, kind)
	var prev any
	prevIndex := -1
	for i, x := range list {
		if strictEqual(field(x, "id"), member(rec, "id")) {
			prev, prevIndex = x, i
			break
		}
	}
	if kind == "companies" || kind == "projects" {
		code := norm(member(rec, "code"))
		rec["code"] = code
		need(allMatch(code, 2, 12, isUpperAlnum), "Short code must contain 2–12 letters or digits")
		need(!slices.ContainsFunc(list, func(x any) bool {
			return !strictEqual(field(x, "id"), member(rec, "id")) && strictEqual(field(x, "code"), code) &&
				(kind == "companies" || strictEqual(field(x, "companyId"), member(rec, "companyId")))
		}), "Short code already exists")
	}
	if kind == "companies" || kind == "suppliers" {
		name := norm(member(rec, "name"))
		need(!slices.ContainsFunc(list, func(x any) bool {
			return !strictEqual(field(x, "id"), member(rec, "id")) && norm(field(x, "name")) == name
		}), "Duplicate master name")
	}
	if kind == "projects" {
		need(slices.ContainsFunc(s.Companies, func(c *Company) bool { return strictEqual(dynString(c.ID), member(rec, "companyId")) }), "Select company")
	}
	var removed []*Category
	if kind == "budgets" {
		removed = r.checkBudget(s, u, d, rec, prev, now)
	}
	if kind == "currencies" {
		id := norm(member(rec, "id"))
		rec["id"] = id
		need(allMatch(id, 3, 3, isUpperASCII) && positive(toNumber(member(rec, "rate"))), "Currency must have a 3-letter code and positive rate")
		rec["rate"] = toNumber(member(rec, "rate"))
		need(id != "USD" || rec["rate"] == 1.0, "USD base rate must be 1")
	}
	if p, ok := prev.(*Project); ok && kind == "projects" {
		need(strictEqual(dynString(p.CompanyID), member(rec, "companyId")), "Project company cannot change")
	}
	if !truthy(member(rec, "id")) {
		rec["id"] = r.randomID()
	}
	rec["name"] = text(member(rec, "name"))
	putMaster(s, kind, prevIndex, rec)
	detail = kind + ": " + toString(rec["name"])
	if reason := get(d, "reason"); truthy(reason) {
		detail = detail.(string) + " — " + toString(reason)
	}
	if len(removed) > 0 {
		names := make([]string, len(removed))
		for i, c := range removed {
			if c.Name != nil {
				names[i] = *c.Name
			}
		}
		detail = detail.(string) + " · deleted categories: " + strings.Join(names, ", ")
	}
	return rec["id"], member(rec, "companyId"), detail
}

// checkBudget validates and normalises a budget record and, for a revision, keeps the
// budget as it was. It returns the categories the revision deletes.
func (r *Rules) checkBudget(s *State, u *User, d any, rec map[string]any, prevRecord any, now int64) (removed []*Category) {
	need(slices.ContainsFunc(s.Projects, func(p *Project) bool {
		return strictEqual(dynString(p.ID), member(rec, "projectId")) && strictEqual(dynString(p.CompanyID), member(rec, "companyId"))
	}), "Select project and company")
	categories, ok := member(rec, "categories").([]any)
	need(ok && len(categories) > 0, "Add budget categories")
	names := map[string]bool{}
	for _, c := range categories {
		names[norm(get(c, "name"))] = true
	}
	need(len(names) == len(categories), "Category names must be unique")
	for _, c := range categories {
		need(text(get(c, "name")) != "" && positive(toNumber(get(c, "amount"))), "Category name and approved amount required")
	}
	want := or(member(rec, "currency"), "USD")
	var currency *Currency
	for _, c := range s.Currencies {
		if strictEqual(dynString(c.ID), want) {
			currency = c
			break
		}
	}
	need(currency != nil, "Select budget currency")
	rec["currency"] = dynString(currency.ID)
	prev, _ := prevRecord.(*Budget)
	if prev != nil && strictEqual(dynString(prev.Currency), rec["currency"]) {
		rec["rate"] = dynNumber(prev.Rate)
	} else {
		rec["rate"] = dynNumber(currency.Rate)
	}
	if strictEqual(member(rec, "type"), "Open") {
		rec["type"] = "Open"
	} else {
		rec["type"] = "Closed"
	}
	// The budget date is the posting date of its approval, not the day it was entered.
	budgetDate := text(member(rec, "date"))
	rec["date"] = budgetDate
	need(validDate(budgetDate) && budgetDate <= today(now), "Enter a valid budget date no later than today")
	if prev == nil {
		rec["revisions"] = []any{}
		return
	}
	need(text(get(d, "reason")) != "", "Budget revision reason required")
	need(strictEqual(dynString(prev.CompanyID), member(rec, "companyId")) && strictEqual(dynString(prev.ProjectID), member(rec, "projectId")),
		"Budget company/project cannot change")
	// Each revision has its own posting date, from the budget date on and in order.
	date := text(get(d, "date"))
	need(validDate(date) && date <= today(now), "Enter a valid revision date no later than today")
	dated := revisionDates(prev)
	need(date >= budgetDate && !slices.ContainsFunc(dated, func(x string) bool { return x < budgetDate }),
		"A revision cannot be dated before the budget date")
	need(!slices.ContainsFunc(dated, func(x string) bool { return x > date }), "A revision cannot be dated before an earlier revision")
	if prev.Categories == nil {
		throw("Cannot read properties of undefined (reading 'filter')")
	}
	// A category can be deleted only when no request refers to it; deleted requests that
	// do can no longer be restored.
	for _, c := range prev.Categories {
		if slices.ContainsFunc(categories, func(x any) bool { return strictEqual(get(x, "id"), dynString(c.ID)) }) {
			continue
		}
		removed = append(removed, c)
	}
	for _, c := range removed {
		for _, o := range liveOrders(s) {
			uses := slices.ContainsFunc(orderCategoryRefs(o), func(ref categoryRef) bool {
				return sameStr(ref.budgetID, prev.ID) && sameStr(ref.categoryID, c.ID)
			})
			need(!uses, "Category "+tpl(c.Name)+" is used by request "+tpl(o.Number)+" and cannot be deleted")
		}
	}
	revisions := []any{}
	if prev.Revisions != nil {
		revisions = toDyn(reflectValue(prev.Revisions)).([]any)
	}
	revision := map[string]any{
		"at":         isoString(now),
		"date":       date,
		"by":         dynString(u.Name),
		"reason":     text(get(d, "reason")),
		"currency":   dynString(prev.Currency),
		"rate":       dynNumber(prev.Rate),
		"type":       *strOr(prev.Type, ptr("Closed")),
		"categories": toDyn(reflectValue(prev.Categories)),
	}
	if prev.Date != nil && *prev.Date != "" {
		revision["budgetDate"] = *prev.Date
	}
	rec["revisions"] = append(revisions, revision)
	return removed
}

// revisionDates is the posting dates of a budget's revisions; revisions saved before they
// had one have none.
func revisionDates(b *Budget) []string {
	var dates []string
	for _, v := range b.Revisions {
		if v != nil && v.Date != nil && *v.Date != "" {
			dates = append(dates, *v.Date)
		}
	}
	return dates
}

// categoryRef names a budget category an order refers to.
type categoryRef struct{ budgetID, categoryID *string }

// orderCategoryRefs is every budget category an order refers to: its allocations and
// those of its amendments (pending, approved and refused), before and after.
func orderCategoryRefs(o *Order) []categoryRef {
	versions := []*Order{o}
	amendments := append(append([]*Amendment{o.Amendment}, o.Amendments...), o.AmendmentAttempts...)
	for _, m := range amendments {
		if m != nil {
			versions = append(versions, m.Previous, m.Data)
		}
	}
	var refs []categoryRef
	for _, v := range versions {
		if v == nil {
			continue
		}
		for _, a := range v.Allocations {
			refs = append(refs, categoryRef{strOr(v.BudgetID, o.BudgetID), a.CategoryID})
		}
	}
	return refs
}

// categoryName is a category's current name, or the latest a revision kept after it was
// deleted; the id when neither has one (nil for undefined).
func categoryName(b *Budget, id *string) *string {
	var found *Category
	if b != nil {
		for _, c := range b.Categories {
			if sameStr(c.ID, id) {
				found = c
				break
			}
		}
		for i := len(b.Revisions) - 1; found == nil && i >= 0; i-- {
			if b.Revisions[i] == nil {
				continue
			}
			for _, c := range b.Revisions[i].Categories {
				if sameStr(c.ID, id) {
					found = c
					break
				}
			}
		}
	}
	if found == nil {
		return id
	}
	return strOr(found.Name, id)
}

// deletedCategory is the name of the first category an order refers to that its budget
// no longer has (Admin deleted it while the order was deleted), or nil. Like the
// JavaScript rules, a missing category without an id also gives nil.
func deletedCategory(s *State, o *Order) *string {
	for _, ref := range orderCategoryRefs(o) {
		var b *Budget
		for _, x := range s.Budgets {
			if sameStr(x.ID, ref.budgetID) {
				b = x
				break
			}
		}
		if b == nil || !slices.ContainsFunc(b.Categories, func(c *Category) bool { return sameStr(c.ID, ref.categoryID) }) {
			return categoryName(b, ref.categoryID)
		}
	}
	return nil
}

// addFunds is budget.addFunds: Finance and Admin add funds to an open budget, more to
// existing categories or new categories. The budget as it was before is kept as a
// revision, with what was added.
func (r *Rules) addFunds(s *State, u *User, a, d any, at string, now int64) (entity, company, detail any) {
	need(isFinanceAdmin(u), "Finance or Admin required")
	var b *Budget
	for _, x := range s.Budgets {
		if strictEqual(dynString(x.ID), get(a, "id")) {
			b = x
			break
		}
	}
	need(b != nil && access(u, b.CompanyID), "Budget not available")
	need(is(b.Type, "Open"), "Funds can be added only to an open budget")
	reason := text(get(d, "reason"))
	need(reason != "", "Note required")
	// The posting date of the addition, from the budget date on and in order.
	date := text(get(d, "date"))
	need(validDate(date) && date <= today(now), "Enter a valid date no later than today")
	need(b.Date == nil || *b.Date == "" || date >= *b.Date, "Funds cannot be dated before the budget date")
	need(!slices.ContainsFunc(revisionDates(b), func(x string) bool { return x > date }), "Funds cannot be dated before an earlier revision")
	list, ok := get(d, "categories").([]any)
	need(ok && len(list) > 0, "Add funds to at least one category")
	var categories []*Category
	if b.Categories != nil {
		categories = make([]*Category, len(b.Categories))
		for i, c := range b.Categories {
			categories[i] = clone(c)
		}
	}
	added := []*Category{}
	for _, x := range list {
		amount := money(toNumber(opt(x, "amount")))
		need(positive(amount), "Each added amount must be more than zero")
		// Only a string id names an existing category; a new category row has none.
		var c *Category
		if id, isID := get(x, "id").(string); isID {
			if categories == nil {
				throw("Cannot read properties of undefined (reading 'find')")
			}
			for _, y := range categories {
				if is(y.ID, id) {
					c = y
					break
				}
			}
		}
		if c == nil && categories == nil && text(get(x, "name")) != "" {
			throw("Cannot read properties of undefined (reading 'some')")
		}
		if c != nil {
			need(!slices.ContainsFunc(added, func(y *Category) bool { return sameStr(y.ID, c.ID) }), "Add to each category once")
			c.Amount = ptr(money(num(c.Amount) + amount))
			added = append(added, &Category{ID: c.ID, Name: c.Name, Amount: ptr(amount)})
		} else {
			name := text(get(x, "name"))
			need(name != "", "Name each new category")
			need(!slices.ContainsFunc(categories, func(y *Category) bool { return norm(dynString(y.Name)) == norm(name) }),
				"Category names must be unique")
			id := r.randomID()
			categories = append(categories, &Category{ID: ptr(id), Name: ptr(name), Amount: ptr(amount)})
			added = append(added, &Category{ID: ptr(id), Name: ptr(name), Amount: ptr(amount)})
		}
	}
	total := 0.0
	for _, c := range added {
		total += *c.Amount
	}
	total = money(total)
	b.Revisions = append(slices.Clone(b.Revisions), &Revision{
		At: ptr(at), Date: ptr(date), By: u.Name, Reason: ptr(reason), Currency: b.Currency, Rate: b.Rate, Type: b.Type,
		Categories: b.Categories, Added: added,
	})
	b.Categories = categories
	return dynString(b.ID), dynString(b.CompanyID),
		tpl(b.Name) + ": " + tpl(b.Currency) + " " + numberToString(total) + " added — " + reason
}

// saveUser is user.save. The API sets the password hash and revokes sessions afterwards.
func (r *Rules) saveUser(s *State, u *User, d any) (entity, detail any) {
	need(is(roleOf(u), "Admin"), "Admin required")
	x := get(d, "record")
	role, ok := get(x, "role").(string)
	need(ok && slices.Contains(Roles, role) && text(get(x, "name")) != "" && text(get(x, "username")) != "" &&
		validEmail(text(get(x, "email"))), "Name, username, email and single role required")
	id := get(x, "id")
	username, email := norm(get(x, "username")), norm(get(x, "email"))
	need(!slices.ContainsFunc(s.Users, func(y *User) bool {
		return !strictEqual(dynString(y.ID), id) && (norm(dynString(y.Username)) == username || norm(dynString(y.Email)) == email)
	}), "Username or email already exists")
	companies := get(x, "companies")
	list, isList := companies.([]any)
	need(role == "Admin" || truthy(get(x, "groupAccess")) || (isList && len(list) > 0), "Assign company access")
	assigned := or(companies, []any{})
	list, isList = assigned.([]any)
	if !isList {
		throw("(x.companies || []).every is not a function")
	}
	for _, c := range list {
		need(slices.ContainsFunc(s.Companies, func(y *Company) bool { return strictEqual(dynString(y.ID), c) }), "Invalid company access")
	}
	var prev *User
	for _, y := range s.Users {
		if strictEqual(dynString(y.ID), id) {
			prev = y
			break
		}
	}
	user := shallow(prev)
	if !truthy(id) {
		id = r.randomID()
	}
	setField(user, "id", id)
	user.Name = ptr(text(get(x, "name")))
	user.Username = ptr(text(get(x, "username")))
	user.Email = ptr(lower(text(get(x, "email"))))
	user.Role = ptr(role)
	setField(user, "companies", assigned)
	user.GroupAccess = ptr(truthy(get(x, "groupAccess")))
	user.Active = ptr(!strictEqual(get(x, "active"), false))
	if prev != nil && is(prev.Role, "Admin") && (!is(user.Role, "Admin") || !*user.Active) {
		need(slices.ContainsFunc(s.Users, func(y *User) bool {
			return !strictEqual(dynString(y.ID), field(user, "id")) && is(y.Role, "Admin") && isTrue(y.Active)
		}), "Keep at least one active Admin")
	}
	deleteField(user, "team")
	deleteField(user, "approvalLevel")
	if prev != nil {
		deleteField(prev, "team")
		deleteField(prev, "approvalLevel")
		*prev = *user // Object.assign(prev, user): user already holds every member of prev
	} else {
		s.Users = append(s.Users, user)
	}
	return field(user, "id"), tpl(user.Username) + ": " + tpl(user.Role)
}

// saveTask is task.save: Finance and Admin maintain project tasks.
func (r *Rules) saveTask(s *State, u *User, d any, at string) (entity, company, detail any) {
	x := or(get(d, "record"), map[string]any{})
	id := get(x, "id")
	var prev *Task
	prevIndex := -1
	if truthy(id) {
		for i, t := range s.Tasks {
			if strictEqual(dynString(t.ID), id) {
				prev, prevIndex = t, i
				break
			}
		}
	}
	need(!truthy(id) || prev != nil, "Task not found")
	projectID := get(x, "projectId")
	if prev != nil {
		projectID = dynString(prev.ProjectID)
	}
	var p *Project
	for _, y := range s.Projects {
		if strictEqual(dynString(y.ID), projectID) {
			p = y
			break
		}
	}
	need(p != nil, "Select a valid project")
	need(canEditTasks(u, p.CompanyID), "Only Planning or Admin can change project tasks")
	name := text(get(x, "name"))
	need(name != "" && utf16Len(name) <= 120, "Task name required (up to 120 characters)")
	status, ok := get(x, "status").(string)
	need(ok && slices.Contains(taskStatuses, status), "Select a task status")
	due := text(get(x, "due"))
	need(due == "" || validDate(due), "Enter a valid due date")
	owner := utf16Slice(text(get(x, "owner")), 80)
	var task *Task
	if prev != nil {
		task = shallow(prev)
	} else {
		task = &Task{ID: ptr(r.randomID()), CreatedAt: ptr(at), CreatedBy: u.ID}
	}
	task.CompanyID, task.ProjectID, task.Name, task.Status = p.CompanyID, p.ID, ptr(name), ptr(status)
	task.Due, task.Owner, task.UpdatedAt = ptr(due), ptr(owner), ptr(at)
	if status == "Done" {
		if prev != nil && is(prev.Status, "Done") {
			task.CompletedAt = prev.CompletedAt
		} else {
			task.CompletedAt = ptr(at)
		}
	} else {
		deleteField(task, "completedAt")
	}
	s.Tasks = put(s.Tasks, prevIndex, task)
	return dynString(task.ID), dynString(p.CompanyID), tpl(p.Name) + ": " + name + " · " + status
}
