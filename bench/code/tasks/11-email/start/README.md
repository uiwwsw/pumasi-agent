# isEmail(text)

Returns true only when all of these hold:

- `text` is a string with no spaces anywhere.
- It has exactly one `@`.
- The part before `@` is not empty.
- The part after `@` has at least one dot, and no part between dots is empty.
- The last part (after the final dot) is 2 or more letters, letters only.
