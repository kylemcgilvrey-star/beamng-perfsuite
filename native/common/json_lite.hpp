// BeamNG Performance Suite native add-on: a small JSON reader and writer.
// Only what the request and status files need: objects, arrays, strings, numbers, booleans, null.
// Input comes from a file the game mod writes, so it is size-limited and never trusted for more
// than the values it is asked for.
#pragma once

#include <cstdio>
#include <cstdlib>
#include <map>
#include <memory>
#include <string>
#include <vector>

namespace json_lite {

struct Value {
	enum class Type { null, boolean, number, string, array, object } type = Type::null;
	bool b = false;
	double n = 0;
	std::string s;
	std::vector<Value> a;
	std::map<std::string, Value> o;

	const Value &operator[](const char *key) const {
		static const Value none;
		if (type != Type::object) return none;
		auto it = o.find(key);
		return it == o.end() ? none : it->second;
	}
	bool as_bool(bool def) const { return type == Type::boolean ? b : def; }
	double as_number(double def) const { return type == Type::number ? n : def; }
	std::string as_string(const std::string &def) const { return type == Type::string ? s : def; }
};

class Parser {
public:
	explicit Parser(const std::string &text) : t(text) {}

	bool parse(Value &out) {
		if (t.size() > 1 << 20) return false;
		pos = 0;
		depth = 0;
		if (!value(out)) return false;
		ws();
		return pos == t.size();
	}

private:
	const std::string &t;
	size_t pos = 0;
	int depth = 0;

	void ws() { while (pos < t.size() && (t[pos] == ' ' || t[pos] == '\n' || t[pos] == '\r' || t[pos] == '\t')) ++pos; }

	bool lit(const char *word) {
		size_t len = std::char_traits<char>::length(word);
		if (t.compare(pos, len, word) != 0) return false;
		pos += len;
		return true;
	}

	bool str(std::string &out) {
		if (pos >= t.size() || t[pos] != '"') return false;
		++pos;
		while (pos < t.size()) {
			char c = t[pos++];
			if (c == '"') return true;
			if (c == '\\') {
				if (pos >= t.size()) return false;
				char e = t[pos++];
				switch (e) {
				case 'n': out += '\n'; break;
				case 'r': out += '\r'; break;
				case 't': out += '\t'; break;
				case 'b': out += '\b'; break;
				case 'f': out += '\f'; break;
				case 'u':
					if (pos + 4 > t.size()) return false;
					out += char(std::strtol(t.substr(pos, 4).c_str(), nullptr, 16) & 0x7f);
					pos += 4;
					break;
				default: out += e; break;
				}
			} else {
				out += c;
			}
			if (out.size() > 4096) return false;
		}
		return false;
	}

	bool value(Value &v) {
		if (++depth > 32) return false;
		ws();
		if (pos >= t.size()) return false;
		char c = t[pos];
		bool ok = false;
		if (c == '{') {
			v.type = Value::Type::object;
			++pos;
			ws();
			if (pos < t.size() && t[pos] == '}') { ++pos; ok = true; }
			else {
				while (true) {
					ws();
					std::string key;
					if (!str(key)) break;
					ws();
					if (pos >= t.size() || t[pos] != ':') break;
					++pos;
					Value child;
					if (!value(child)) break;
					v.o[key] = std::move(child);
					ws();
					if (pos < t.size() && t[pos] == ',') { ++pos; continue; }
					if (pos < t.size() && t[pos] == '}') { ++pos; ok = true; }
					break;
				}
			}
		} else if (c == '[') {
			v.type = Value::Type::array;
			++pos;
			ws();
			if (pos < t.size() && t[pos] == ']') { ++pos; ok = true; }
			else {
				while (true) {
					Value child;
					if (!value(child)) break;
					v.a.push_back(std::move(child));
					ws();
					if (pos < t.size() && t[pos] == ',') { ++pos; continue; }
					if (pos < t.size() && t[pos] == ']') { ++pos; ok = true; }
					break;
				}
			}
		} else if (c == '"') {
			v.type = Value::Type::string;
			ok = str(v.s);
		} else if (lit("true")) { v.type = Value::Type::boolean; v.b = true; ok = true; }
		else if (lit("false")) { v.type = Value::Type::boolean; v.b = false; ok = true; }
		else if (lit("null")) { v.type = Value::Type::null; ok = true; }
		else {
			const char *start = t.c_str() + pos;
			char *end = nullptr;
			double d = std::strtod(start, &end);
			if (end != start) {
				v.type = Value::Type::number;
				v.n = d;
				pos += size_t(end - start);
				ok = true;
			}
		}
		--depth;
		return ok;
	}
};

inline bool parse(const std::string &text, Value &out) { return Parser(text).parse(out); }

// Writer helpers.
inline std::string quote(const std::string &s) {
	std::string r = "\"";
	for (unsigned char c : s) {
		if (c == '"' || c == '\\') { r += '\\'; r += char(c); }
		else if (c < 0x20) { char b[8]; std::snprintf(b, sizeof(b), "\\u%04x", c); r += b; }
		else r += char(c);
	}
	return r + "\"";
}

inline std::string num(double v) {
	char b[32];
	std::snprintf(b, sizeof(b), "%.4g", v);
	return b;
}

} // namespace json_lite
