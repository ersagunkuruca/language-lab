# The library

Everything a program can use without writing it, by topic: its type and what it does. Printed by `node library/reference.ts` from the notes in src/lang/notes.ts and the modules' comments; LANGUAGE.md explains the ideas.

How to read a type: `(Float64, Float64) -> Float64` takes two Float64s and gives one. Effects go in the arrow: `() -[Random]-> Float64` takes nothing, may draw random numbers, and gives a Float64. A small letter (`a`, `b`) is any type, the same one wherever the letter appears in that type; `List a` is a list of anything. A name with no arrow (`i : Complex`) is a value.

## Numbers

There are six kinds of number. Int is a whole number of any size. Float64 is a floating-point number, like most languages' (0.1 + 0.2 isn't exactly 0.3). Rational is an exact fraction. Algebraic is an exact root of a polynomial, like √2, so √2 · √2 is exactly 2. Complex is re + im·i. Fixed counts steps of 2⁻³², the same bits on every machine. Float32 is the 32-bit float a GPU computes in, each step rounded to it, so it gives the same answer on the CPU and on a GPU. Word8, Word16, Word32 and Word64 wrap around at 2⁸, 2¹⁶, 2³² and 2⁶⁴, for hashes, generators and bytes, with bits and, or, xor and shifts (Bits, which Int has too). Mat2, Mat3 and Mat4 are small matrices, with · the matrix product. One + − · < works on all of them, and one divide on all but Int (whose quotient and remainder are another operation), and the checker works out which kind you mean. Together they are the Numbers, and a type says "where a is a Number" when any of them will do. A plain literal is some Number too: 3 is an Int where an Int is needed and a Float64 where a Float64 is, 0.5 can be anything but an Int. One that nothing fixes is an Int when it is whole and an exact fraction when it isn't, so 2 + 3 and 0.1 + 0.2 alone are exact (0.1 + 0.2 = 0.3); as float64 of one says Float64, and a number with a unit, 2 s, is a Float64. A value given where a larger kind is needed goes into it by itself (an Int into Rational or Float64, a Rational into Float64, a Float64 into Complex; see Embeddings), and never the other way: whole part goes back to an Int, and as fraction to a Rational. The versions "at Float64" and "at Int" are what the one + turns into once the kind is known, so the palette offers the one +. A type of your own joins the one + − · −x with a definition of type Arithmetic T, and the one < with one of type Ordered T.

- **add** : `(a, a) -> a`. a + b, at any Number: Int, Float64, Rational, Algebraic, Complex (and records of Float64s through the vectors module).
- **subtract** : `(a, a) -> a`. a − b, at any Number.
- **multiply** : `(a, a) -> a`. a · b, at any Number. At Complex it's the complex product.
- **negate** : `(a) -> a`. −a, at any Number.
- **less than** : `(a, a) -> Bool`. a < b, at any type with <: every Number but Complex, Text (alphabetical, as comes before), and a type with an Ordered of its own. at most, more than, at least, smaller and larger are written with it, so they take the same types.
- **abs** : `(a) -> a`. The size of a number without its sign, at any type with < and −x: Float64, Int, Rational and the other ordered numbers. Written with them, so it takes the same types.
- **Arithmetic** (type). An interface: the one + − · and −x, for any type that implements them. Float64, Int, Rational, Complex, Dual and Algebraic implement it in the prelude; a type of your own joins with a definition of type Arithmetic T, written arithmetic(its +, its −, its ·, its −x). A record of numbers without one gets them part by part. Resolved before the program runs, so it costs nothing (INTERFACES.md).
- **Ordered** (type). An interface: the one <, for any type that implements it. The prelude's at most, smaller, sort and the rest then work on that type too. A type of your own joins with a definition of type Ordered T, written ordered(its <).
- **Literal** (type). An interface: how a number written in the program is spelled at a type of your own. from fraction(top, bottom) is given the number's digits as written, so 2 is from fraction(2, 1) and 0.25 from fraction(1, 4): literal at quaternion = literal((top, bottom) => quaternion(top / bottom, 0, 0, 0)) makes 2 · i the quaternion 2i. A record of Float64s with none gets the number in every part.
- **by its ways** : `a`. In an implementation, a field left to the interface's ways: the compiler puts in the cheapest way that ends in a field the implementation gives. Trig at your type can give sin and leave cos by its ways, or the other way round (WAYS.md).
- **at most** : `(a, a) -> Bool where a has <`. a ≤ b: not b < a.
- **more than** : `(a, a) -> Bool where a has <`. a > b: b < a.
- **at least** : `(a, a) -> Bool where a has <`. a ≥ b: not a < b.
- **smaller** : `(a, a) -> a where a has <`. The smaller of two numbers (min); a shader's min.
- **larger** : `(a, a) -> a where a has <`. The larger of two numbers (max); a shader's max.
- **Trig** (type). An interface: sin, cos, tan, exp and log, for any type that implements them. An implementation is a definition of type Trig T, written trig(its sin, its cos, …); Float64's is the builtins. A use is resolved to the type's own function before the program runs, so it costs nothing (INTERFACES.md).
- **sin** : `(a) -> a where a has Trig`. Sine of an angle in radians, at any type with Trig (Float64 now; dual numbers next).
- **cos** : `(a) -> a where a has Trig`. Cosine of an angle in radians, at any type with Trig.
- **tan** : `(a) -> a where a has Trig`. Tangent of an angle in radians, at any type with Trig.
- **exp** : `(a) -> a where a has Trig`. e to the power x, at any type with Trig.
- **log** : `(a) -[Choice]-> a where a has Trig`. The natural logarithm, at any type with Trig (the debugging effect is Log, a different thing).
- **Division** (type). An interface: the one ÷, divide, for any type that implements it. Float64, Rational, Complex, Dual, Fixed and Algebraic do (the prelude's), and a type of your own joins with a definition of type Division T. Int doesn't: its quotient and remainder are another operation. Dividing by 0 has no answer, so divide has Choice.
- **divide** : `(a, a) -[Choice]-> a where a has Division`. a ÷ b, at any number but Int: exact at Rational, Fixed and Algebraic, floating point at Float64, the complex quotient at Complex. Dividing by 0 has no answer, so it has Choice.
- **Rounding** (type). An interface: rounding, floor, whole part and show decimals, for any number that implements it. Float64 does, and so do an exact fraction (Rational), a Fixed and an Algebraic, exactly: floor((0.7 + 0.1) · 10) is 8 on the decimals as written, and floor(square root(2)) is 1.
- **floor** : `(a) -> a where a has Rounding`. x rounded down to a whole number of its own type: floor(2.7) is 2, floor(−0.5) is −1. Exact on an exact fraction. whole part gives an Int.
- **whole part** : `(a) -[Choice]-> Int where a has Rounding`. x rounded down, as an Int: whole part(2.7) is 2. Exact on an exact fraction. It has Choice for a number type that may have no whole part; each of the library's has one, and an overflowed Float64 stops there, as it does wherever it is used.
- **show decimals** : `(a, Int) -> Text where a has Rounding`. x as text with `places` digits after the point, rounded half away from 0 and keeping trailing zeros: show decimals(2.5, 3) is "2.500", show decimals(−0.0004, 3) is "0.000". Exact on an exact fraction: show decimals(1.005, 2) is "1.01". A Float64 is rounded as the number it exactly is, which for 1.005 is just under: "1.00". With places below 0, rounded to tens, hundreds and so on: show decimals(1250, -2) is "1300".
- **mod** : `(a, a) -[Choice]-> a where a has Rounding`. What is left of a after whole steps of b, with b's sign: mod(7.5, 2) is 1.5 and mod(−7.5, 2) is 0.5. Exact on an exact fraction: mod(0.3, 0.1) is 0. No answer by 0, so Choice; none is needed when b is known not to be 0.
- **ceiling** : `(a) -> a where a is a Number, and a has Rounding`. x rounded up to a whole number of its own type: ceiling(2.1) is 3, ceiling(−2.5) is −2. Exact on an exact number. whole part(ceiling(x)) is the Int.
- **round** : `(a) -> a where a is a Number with <, and a has Rounding`. x rounded to the nearest whole number of its own type, a half going away from 0: round(2.5) is 3, round(−2.5) is −3, round(2.4) is 2. Exact on an exact number, so round(0.5) is 1 where a Float64 sum just under a half would go down. show decimals rounds to digits after the point.
- **Power** (type). An interface: power, a number to a whole power, for any number that implements it. Int, Float64, Float32, an exact fraction (Rational) and an exact root (Algebraic) do, each in its own type, so a fraction's power is exact.
- **power** : `(a, Int) -[Choice]-> a where a has Power`. x to a whole power, in x's own type: power(0.1, 2) is 0.01 exactly, power(2, 100) a whole number of 31 digits, and a fraction to a negative power its inverse's (power(0.5, −2) is 4). No answer, so Choice, for an Int to a negative power and for 0 to one; none is needed when the exponent is known not to be negative.
- **Reading** (type). An interface: read number, the number a text spells, for any number that implements it. Int, Float64, Float32, an exact fraction (Rational) and an exact root (Algebraic) do, each in its own type, as a number written in the program is in the type of where it is used.
- **read number** : `(Text) -[Choice]-> a where a has Reading`. The number a text spells, in the type of where it is used: read number("30.5") is 30.5, and "-2", ".5" and "1e-3" read too, and so does a fraction as show writes it, "1/3" (not as a Float64). Where nothing settles the type it is an exact fraction, so read number("0.1") + 0.2 = 0.3; as a Float64 it is the nearest one, and as an Int only a whole number reads. No answer when the text isn't a number.
- **divide** : `(Float64, Float64) -[Choice]-> Float64`. a ÷ b for Float64s (floating point, so 1 ÷ 3 is 0.333…; dividing by 0 has no answer, so it has Choice). For exact division use fractions. The one divide (Division) is this at Float64.
- **sqrt** : `(Float64) -[Choice]-> Float64`. The square root.
- **power** : `(Float64, Float64) -[Choice]-> Float64`. a to the power b.
- **atan2** : `(Float64, Float64) -> Float64`. The angle of the point (x, y) from the x axis, in radians: atan2(y, x).
- **abs** : `(Float64) -> Float64`. The size of a Float64 without its sign.
- **floor** : `(Float64) -> Float64`. The Float64 rounded down to a whole one, still a Float64. whole part gives an Int.
- **mod** : `(Float64, Float64) -[Choice]-> Float64`. The remainder of a ÷ b, never negative when b is positive: mod(−1, 3) is 2.
- **round to Float32** : `(Float64) -> Float64`. The nearest Float64 a GPU can hold (32-bit floating point).
- **show** : `(Float64) -> Text`. A Float64 as text: show(2.5) is "2.5". Up to nine decimals, so 0.1 + 0.2 shows 0.3; a nonzero number smaller than 0.000001 shows exactly, as 1e-12, never as 0.
- **show exactly** : `(Float64) -> Text`. A Float64 as the shortest text that reads back as it: show exactly(0.1 + 0.2) is "0.30000000000000004". What json printed writes a number with.
- **range** : `(Float64) -> List Float64`. The Float64s 0, 1, … up to n − 1, as a list.
- **show decimals** : `(Float64, Int) -> Text`. x as text with `places` digits after the point, rounded half away from 0 and keeping trailing zeros: show decimals(2.5, 3) is "2.500", show decimals(-0.0004, 3) is "0.000". Rounded as the number the Float64 exactly is. For when show's up to nine places would jump about.
- **near** : `(Float64, Float64) -> Bool`. Whether two Float64s agree to the precision floats carry: within 1e-9 of each other, relative to their size. equal is exact, so √2 · √2 isn't equal to 2, but it is near it.
- **as float64** : `(Float64) -> Float64` (numbers module). A number as a Float64 (a 64-bit float, what most machines compute in): as float64 of 0.1 is the Float64 nearest 0.1, settled before the program runs, so the sum of 0.1 and 0.2 at it is 0.30000000000000004 as on any machine. It gives a Float64 back as it is. An Int, a fraction, a Fixed and a Float32 each have an as float64 of their own.
- **quotient** : `(Int, Int) -[Choice]-> Int`. a ÷ b rounded down to a whole number. No answer (Choice) when b is 0; none where b is known not to be, as in quotient(n, 2).
- **remainder** : `(Int, Int) -[Choice]-> Int`. What's left of a after quotient(a, b) times b; it has b's sign. No answer when b is 0, so Choice, except where b is known not to be: remainder(n, 3) has none.
- **power** : `(Int, Int) -[Choice]-> Int`. a to the power b for Ints. No answer when b is negative, so Choice, except where b is known not to be: power(n, 2) has none.
- **lowest terms** : `(Int, Int) -> (Int, Int)`. Both divided by their greatest common divisor, the second made positive: how a fraction is kept.
- **read whole number** : `(Text) -[Choice]-> Int`. The Int a text spells, as show writes it: "42" or "-42". No answer for anything else, "+42", "042" and " 42" among them; read number takes the first two.
- **as float64** : `(Int) -> Float64`. The Int as a Float64.
- **whole part** : `(Float64) -[Choice]-> Int`. The Float64 rounded down, as an Int: whole part(2.7) is 2. An overflowed one stops there.
- **abs** : `(Int) -> Int`. The size of an Int without its sign.
- **shifted down** : `(Int, Int) -> Int`. floor(a / 2ⁿ): a shifted down n places, rounded towards −∞, so shifted down(−1, 1) is −1. A negative n shifts up. Fixed's · uses it.
- **show** : `(Int) -> Text`. An Int as text.
- **range** : `(Int) -> List Int`. The Ints 0, 1, … up to n − 1, as a list.
- **whole of** : `(Float64) -> Int`. The whole number at or below x, as an Int: whole of(2.7) is 2, whole of(-0.5) is -1. Always an answer, since a Float64 is finite (whole part is the same as a Choice).
- **divided or** : `(Float64, Float64, Float64) -> Float64`. a / b, or otherwise when b is 0: divided or(waited, patients, 0) is the mean, or 0 with no patients.
- **as int** : `(Int) -> Int`. A number as an Int (every whole number, with no largest): as int(k) says k is an Int, and as int(0) is the Int 0, settled before the program runs. It gives the number back as it is; a number that isn't whole can't be given to it.
- **range from** : `(Int, Int) -> List Int`. The Ints from start up to end, end left out: range from(2, 5) is [2, 3, 4]. Empty when end is not after start.
- **Rational** (type) (numbers module). An exact fraction, top/bottom, always in lowest terms. The same + − · < work on it. Make one with fraction(1, 3) or as fraction(n); its constructor ratio is private to the library, which keeps the rule.
- **fraction** : `(Int, Int) -[Choice]-> Rational` (numbers module). top/bottom, exactly, in lowest terms (Euclid's algorithm, textbook); no answer when bottom is 0.
- **as fraction** : `(Int) -> Rational` (numbers module). The whole number n as a fraction, n/1.
- **as float64** : `(Rational) -> Float64` (numbers module). The nearest Float64.
- **Complex** (type) (numbers module). A complex number re + im·i, a record of two Float64s. The same + − · work on it (· is the complex product); it has no <.
- **as complex** : `(Float64) -> Complex` (numbers module). The Float64 x as a complex number, x + 0i.
- **i** : `Complex` (numbers module). i, the square root of −1: i · i is −1.
- **complex conjugate** : `(Complex) -> Complex` (numbers module). a − bi for a + bi: the same point mirrored across the real line. z · conjugate(z) is |z|².
- **modulus** : `(Complex) -> Float64` (numbers module). |z|, how far z is from 0 (the vectors module's magnitude says the same). Its square has to fit a Float64: with a part past about 1e154 it overflows, and with every part below about 1e-154 it loses digits, down to 0 under 1e-162.
- **angle of** : `(Complex) -> Float64` (numbers module). The angle from the positive real line to z, in radians, between −π and π (atan2).
- **from polar** : `(Float64, Float64) -> Complex` (numbers module). The complex number size away from 0 at this angle: size·(cos angle + i sin angle).
- **complex exp** : `(Complex) -> Complex` (numbers module). e to the z: eᵃ(cos b + i sin b) for a + bi, Euler's formula (textbook). complex exp(i · π) is −1.
- **complex sqrt** : `(Complex) -> Complex` (numbers module). √z for a complex number, the root with a real part of 0 or more: complex sqrt(−4) is 2i. Float64's sqrt has no answer below 0; this one always has.
- **complex log** : `(Complex) -[Choice]-> Complex` (numbers module). log z for a complex number: log|z| + i·(its angle, between −π and π). complex log(−1) is iπ. No answer at 0.
- **complex power** : `(Complex, Complex) -[Choice]-> Complex` (numbers module). z to the power w, e^(w · log z), the principal value: complex power(−8, 1/3) is 1 + 1.732i. 0 to a power with a real part above 0 is 0; to any other, no answer.
- **complex asin** : `(Complex) -> Complex` (numbers module). asin z for a complex number, the principal value: complex asin(2) is π/2 + 1.317i. Float64's asin has no answer outside −1 to 1; this one always has.
- **complex acos** : `(Complex) -> Complex` (numbers module). acos z for a complex number, the principal value: complex acos(2) is −1.317i. Float64's acos has no answer outside −1 to 1; this one always has.
- **table product** : `(List (Table entry a), a, a) -> a`. a · b in an algebra given by its multiplication table: each line says what two basis elements multiply to, as times(i, i, −1). Complex numbers, dual numbers and quaternions are each one table (ALGEBRA-TABLES.md).
- **complex table** : `List (Table entry Complex)` (numbers module). Complex's multiplication table: 1 · 1 = 1, 1 · i = i, i · 1 = i, i · i = −1. table product(complex table, z, w) is z · w.
- **clifford table** : `(List Float64) -> List (Table entry a) where a is a Number`. The multiplication table of a Clifford algebra, for table product: its basis vectors square to `squares` (1, −1 or 0 each; Cl(p, q, r) is p ones, q minus ones, r zeros), and your record type's parts are its blades in the order 1, e₁, e₂, e₁e₂, e₃, e₁e₃, e₂e₃, e₁e₂e₃, … . clifford table([−1]) is the complex numbers, [0] the dual numbers, [1] the split-complex ones, [−1, −1] the quaternions (i = e₁, j = e₂, k = e₁e₂), [1, 1, 1] Cl(3, 0) and [1, 1, 1, 0] projective geometric algebra (ALGEBRA-TABLES.md).
- **clifford algebra** : `(List Float64) -> Algebra a where a is a Number`. A Clifford algebra from its signature, built once: its basis vectors square to `squares` (1, −1 or 0 each; Cl(p, q, r) is p ones, q minus ones, r zeros), and your record type's parts are its blades in clifford table's order. It holds the multiplication table, so clifford sandwich, reflect, exp and the others take it and don't build a table on every call. Make it once, as a definition with its type: pga : Algebra Pga = clifford algebra([1, 1, 1, 0]).
- **clifford product** : `(Algebra a, a, a) -> a`. a · b, the geometric product in the algebra (clifford algebra makes one): table product with the algebra's table.
- **clifford reverse** : `(Algebra a, a) -> a`. x̃, the reverse of x in the algebra (clifford algebra makes one): each blade's vectors in the opposite order, so e₁₂ becomes −e₁₂ and vectors stay. A rotor R turns a vector v into R · v · R̃. In Cl(3, 0) the rotor that turns by θ in the e₁e₂ plane is cos(θ/2) − sin(θ/2)e₁₂, and the rotors 1, e₂₃, e₁₃, e₁₂ multiply as the quaternions do.
- **clifford versor inverse** : `(Algebra a, a) -[Choice]-> a`. v⁻¹ for a versor v, ṽ / (v ṽ): a non-null vector's, a rotor's, a motor's or a blade's, for which v ṽ is a number. No answer when v ṽ isn't a number (v isn't a versor, such as 1 + e₁) or is 0 (a null vector such as e₀ in projective geometric algebra). clifford versor inverse(algebra, 2e₁) is ½e₁.
- **clifford sandwich** : `(Algebra a, a, a) -> a`. r · x · r̃ in the algebra (clifford algebra makes one): how a rotor or a motor moves x. In Cl(3, 0) a rotor turns vectors; in projective geometric algebra ([1, 1, 1, 0]) a motor turns and moves points, and two motors compose by their product.
- **clifford reflect** : `(Algebra a, a, a) -[Choice]-> a`. n̂ · x · n⁻¹: x reflected in the plane (in n dimensions, the hyperplane) that is perpendicular to the vector n. In projective geometric algebra, n is a plane and x a point, which comes back with weight −1, the same point.
- **clifford project** : `(Algebra a, a, a) -[Choice]-> a`. The part of the vector x that lies in the blade b, ½(x − b̂ x b⁻¹): onto a line when b is a vector, onto a plane when b is a bivector such as e₁e₂. b must not be null (b b̃ ≠ 0).
- **clifford exp** : `(Algebra a, a) -> a`. e^b for a bivector b whose square is a number: a rotor when b² < 0, 1 + b when b² = 0 (a translator in projective geometric algebra) and cosh/sinh when b² > 0. The rotor turning by θ in the plane B with B² = −1 is clifford exp(algebra, −θ/2 · B). When b² isn't a number (a field with E·B ≠ 0, a screw motion), it sums the series instead, by scaling and squaring.
- **clifford outer** : `(Algebra a, a, a) -> a`. a ∧ b, the outer product in the algebra (clifford algebra makes one): e_A ∧ e_B is e_A e_B when the blades share no vector, else 0. Two vectors span a plane (e₁ ∧ e₂ = e₁₂), and a vector with itself gives 0.
- **clifford inner** : `(Algebra a, a, a) -> a`. a ⌋ b, the left contraction: e_A ⌋ e_B is e_A e_B when every vector of A is in B, else 0. A vector contracted with a bivector gives the vector in that plane at right angles to it (e₁ ⌋ e₁₂ = e₂); a vector with a vector is their dot product.
- **clifford grade** : `(Algebra a, Int, a) -> a`. x's grade-k part: only its parts on blades of k vectors. Grade 0 is the scalar, 1 the vector, 2 the bivector.
- **clifford dual** : `(Algebra a, a) -> a`. x's dual by complement: e_A becomes ± e_Ā, the blade of the vectors A doesn't have, signed so that e_A ∧ dual(e_A) is the pseudoscalar. It works in projective geometric algebra, whose pseudoscalar squares to 0.
- **clifford undual** : `(Algebra a, a) -> a`. Undoes clifford dual: clifford undual(algebra, clifford dual(algebra, x)) is x.
- **clifford regressive** : `(Algebra a, a, a) -> a`. a ∨ b, the regressive product, undual(dual(a) ∧ dual(b)): in projective geometric algebra the line through two points, or the point where two lines meet in the plane.
- **clifford part** : `(Algebra a, a, List Int) -> Float64`. x's part on a blade named by its vectors, numbered from 1 in the order of the algebra's squares: clifford part(algebra, x, [1, 2]) reads e₁₂. In projective geometric algebra ([1, 1, 1, 0]) e₀ is vector 4. Another order flips the sign once per swap ([2, 1] reads −e₁₂), and a vector named twice reads 0.
- **clifford with part** : `(Algebra a, a, List Int, Float64) -> a`. x with its part on a blade, named by its vectors as clifford part names it, set to `value`, the other parts kept: clifford with part(algebra, zero, [1, 2], 2) is 2e₁₂. Several calls build a multivector by blade.
- **Table entry** (type). One line of an algebra's multiplication table: times(left, right, gives) says left · right is gives, for two basis elements. table product multiplies by a list of them.
- **Algebra** (type). A Clifford algebra built once by clifford algebra(squares) from its signature alone: its signature, its basis (the record type's, L264), each blade beside its basis element, and its multiplication table. The clifford functions take one, so a product, sandwich, reflection or exp doesn't build a table on every call.
- **Mat2** (type) (numbers module). A 2 × 2 matrix of Float64s, in rows: mat2(m11, m12, m21, m22). + and − go part by part, · is the matrix product, and a plain number is that many times the identity, so m + 1 adds 1 down the diagonal.
- **Mat3** (type) (numbers module). A 3 × 3 matrix of Float64s, in rows. + and − go part by part, · is the matrix product, and a plain number is that many times the identity.
- **Mat4** (type) (numbers module). A 4 × 4 matrix of Float64s, in rows, the size of a 3D transform. + and − go part by part, · is the matrix product, and a plain number is that many times the identity.
- **matrix table** : `(List (List a)) -> List (Table entry a)`. The multiplication table of n × n matrices, for table product, from rows of basis elements: E_ij · E_jl = E_il and every other product of two of them is 0. The numbers module's Mat2, Mat3 and Mat4 use it for their ·.
- **Fixed** (type) (numbers module). A fixed-point number: an Int counting steps of 2⁻³², so 1.5 is fixed(6442450944). The same + − · < work on it, with · rounded down to a step, and the answer has the same bits on every machine. A step is 2⁻³² anywhere, so a position far from the origin keeps its precision (FIXED-POINT.md).
- **as fixed** : `(Int) -> Fixed` (numbers module). A whole number as a Fixed, exactly.
- **as float64** : `(Fixed) -> Float64` (numbers module). A Fixed as the nearest Float64, for drawing or printing. Past 2⁵³ steps (about 2 million) it drops the last bits; the Fixed keeps them.
- **square root fixed** : `(Fixed) -[Choice]-> Fixed` (numbers module). √x for Fixed, rounded down to a step, the same bits on every machine; no answer below 0.
- **multiply divide fixed** : `(Fixed, Fixed, Fixed) -[Choice]-> Fixed` (numbers module). a · b ÷ c for Fixed with nothing rounded but the end: the product is kept whole and the quotient rounded down to a step, where a · b ÷ c rounds a · b first and loses a product under one step. No answer when c is 0.
- **Float32** (type) (numbers module). A 32-bit float (IEEE 754 binary32), what a GPU computes in. The same + − · ÷ < work on it, each step rounded to the nearest Float32, so a Float32 program gives the same answer on the CPU, compiled and on a GPU. A literal is rounded once from its digits. Make one from a Float64 with as float32; its case is private, which keeps every value a Float32.
- **as float32** : `(Float64) -> Float32` (numbers module). The Float32 nearest a Float64 (ties to even). Past 3.4 · 10³⁸ it overflows, which stops the program as any overflow does.
- **as float64** : `(Float32) -> Float64` (numbers module). A Float32 as the Float64 it is, exactly.
- **square root float32** : `(Float32) -[Choice]-> Float32` (numbers module). √x for Float32, rounded once, as a GPU's correctly rounded square root gives; no answer below 0.
- **Word8** (type). Whole numbers from 0 to 255 that wrap around: + − · keep the low 8 bits, so 255 + 1 is 0. Made by as word8. For bytes and binary formats.
- **Word16** (type). Whole numbers from 0 to 65,535 that wrap around: + − · keep the low 16 bits. Made by as word16. For 16-bit audio samples and binary formats.
- **Word32** (type). Whole numbers from 0 to 2³² − 1 that wrap around: + − · keep the low 32 bits. Made by as word32. For hashes (FNV-1a), generators (xorshift) and samples.
- **Word64** (type). Whole numbers from 0 to 2⁶⁴ − 1 that wrap around: + − · keep the low 64 bits. Made by as word64. For 64-bit hashes and generators.
- **as word8** : `(Int) -> Word8`. The 8-bit word of an Int: its low 8 bits, so as word8(300) is 44 and as word8(−1) is 255. + − · wrap around, < is unsigned, and bits and, or, xor and shifts work on it. Its bits are the Int in its field bits.
- **as word16** : `(Int) -> Word16`. The 16-bit word of an Int: its low 16 bits, so as word8(300) is 44 and as word8(−1) is 255. + − · wrap around, < is unsigned, and bits and, or, xor and shifts work on it. Its bits are the Int in its field bits.
- **as word32** : `(Int) -> Word32`. The 32-bit word of an Int: its low 32 bits, so as word8(300) is 44 and as word8(−1) is 255. + − · wrap around, < is unsigned, and bits and, or, xor and shifts work on it. Its bits are the Int in its field bits.
- **as word64** : `(Int) -> Word64`. The 64-bit word of an Int: its low 64 bits, so as word8(300) is 44 and as word8(−1) is 255. + − · wrap around, < is unsigned, and bits and, or, xor and shifts work on it. Its bits are the Int in its field bits.
- **Bits** (type). An interface: and, or, xor and shifts on a type's bits. Int and the words implement it, so a hash written with bits xor works at Word32 and Word64 alike.
- **bits and** : `(a, a) -> a where a has Bits`. The bits both a and b have: at a word, its n bits; at Int, two's complement (a negative has ones going on forever).
- **bits or** : `(a, a) -> a where a has Bits`. The bits either a or b has, at a word or an Int.
- **bits xor** : `(a, a) -> a where a has Bits`. The bits exactly one of a and b has, at a word or an Int: a hash's step (FNV-1a) and a generator's (xorshift).
- **shifted up** : `(a, Int) -> a where a has Bits`. x moved up n places, x · 2ⁿ: at a word the bits that pass the top are dropped, so shifted up(as word8(129), 1) is 2.
- **shifted down** : `(a, Int) -> a where a has Bits`. x moved down n places, rounded towards −∞ (at a word, the low bits are dropped).
- **int bits and** : `(Int, Int) -> Int`. The bits both a and b have, in two's complement (a negative has ones going on forever): Int's bits and in Bits.
- **int bits or** : `(Int, Int) -> Int`. The bits either a or b has, in two's complement: Int's bits or in Bits.
- **int bits xor** : `(Int, Int) -> Int`. The bits exactly one of a and b has, in two's complement: Int's bits xor in Bits.
- **Extended** (type). A number of type a, or −∞ or +∞ around it: minus infinity, finite(value) or plus infinity. Float64 has no infinities of its own, so a bound with no end, the least of no numbers, or a distance not reached yet is an Extended. extended add, subtract and multiply follow the extended reals and have no answer for ∞ − ∞ and 0 · ∞; its order is total.
- **extended less** : `(Extended a, Extended a) -> Bool where a has <`. a < b for Extended numbers: −∞ is below every number and +∞ above, so the order is total. compare and sort give the same order.
- **extended add** : `(Extended a, Extended a) -[Choice]-> Extended a where a is a Number`. a + b with ±∞: ∞ + 1 is ∞ and −∞ + −∞ is −∞. ∞ + −∞ has no answer.
- **extended negate** : `(Extended a) -> Extended a where a is a Number`. −a with ±∞: −(+∞) is −∞.
- **extended subtract** : `(Extended a, Extended a) -[Choice]-> Extended a where a is a Number`. a − b with ±∞: ∞ − 1 is ∞. ∞ − ∞ has no answer.
- **extended multiply** : `(Extended a, Extended a) -[Choice]-> Extended a where a is a Number with <`. a · b with ±∞: −2 · ∞ is −∞ and −∞ · −∞ is ∞. 0 · ∞ has no answer.
- **minimum** : `(List a) -> Extended a where a has <`. The smallest of the numbers, as an Extended: +∞ when there are none, so it is minimum's identity and a fold over an empty list still has an answer.
- **maximum** : `(List a) -> Extended a where a has <`. The largest of the numbers, as an Extended: −∞ when there are none.
- **Dual** (type) (numbers module). A dual number, value + slope·ε where ε · ε is 0: a record of two Float64s. The same + − · work on it, · by the product rule, and sin, cos, tan, exp and log by the chain rule, so f(dual(x, 1)) carries f′(x) along with f(x) (forward-mode automatic differentiation).
- **as dual** : `(Float64) -> Dual` (numbers module). The Float64 x as a dual number whose derivative part is 0: a constant.
- **slope by duals** : `((Dual) -[e]-> Dual, Float64) -[e]-> Float64` (numbers module). f′(x), worked out by giving f the dual number x + 1ε and reading the slope of what comes back (forward-mode automatic differentiation). f must work on duals: write it with the generic + − · and Trig. derivative(f) gives the same number by differentiating f's code.
- **dual table** : `List (Table entry Dual)` (numbers module). Dual numbers' multiplication table: 1 · 1 = 1, 1 · ε = ε, ε · 1 = ε, and ε · ε = 0, which needs no line. table product(dual table, x, y) is x · y.
- **Algebraic** (type). An exact real number that solves a polynomial equation with whole-number coefficients, like √2 (x² = 2) or the golden ratio (x² = x + 1). Held by that equation and which of its roots it is, so √2 · √2 is exactly 2 and < always answers. The same + − · < work on it. Make one with square root, root, or as algebraic; digits shows as many digits as you ask for (EXACT-REALS.md).
- **Real** (type). An exact real number, held by how it was made (fractions, + − ·), that works itself out as closely as you ask: approximate(x, p) is within 1/2ᵖ. The same + − · work on it. real pi() is π, and real digits shows as many decimals as you ask, and real less than compares two, narrowing until they come apart or the fuel runs out (EXACT-REALS.md, step 4).
- **as algebraic** : `(Rational) -> Algebraic` (numbers module). A fraction as an Algebraic number, exactly.
- **as real** : `(Rational) -> Real` (numbers module). A fraction as a Real, exactly.
- **algebraic as fraction** : `(Algebraic) -[Choice]-> Rational` (numbers module). The fraction an Algebraic number is, when it is one: algebraic as fraction(√2 · √2) is 2. No answer (Choice) for √2.
- **approximate** : `(Real, Int) -> Int`. approximate(x, p) is an Int m with x within 1/2ᵖ of m/2ᵖ: x lies between (m − 1)/2ᵖ and (m + 1)/2ᵖ. Asking a larger p narrows it; what it works out is kept with the value.
- **real pi** : `() -> Real`. π as a Real, exactly: real digits(real pi(), 50) gives fifty of its decimals (Machin's formula).
- **real digits** : `(Real, Int) -> Text`. real digits(x, n) is x rounded to n decimals, as text: right to within one in the last place, since whether a Real is just below or just above a decimal can't always be told. A negative one starts with −, the minus sign, where show writes the hyphen - that read number reads.
- **real less than** : `(Real, Real, Int) -[Choice]-> Bool`. real less than(a, b, fuel) is a < b, worked out by narrowing both until they come apart, to at most 1/2^fuel. Two equal Reals never come apart, so when they are still that close it has no answer (Choice): real less than(real pi(), 22/7, 64) is true.
- **less than at real** : `(Real, Real) -[Diverge]-> Bool`. a < b at Real, which is what < means there: both are narrowed until they come apart. Two equal Reals never do, so it may not finish (Diverge); real less than takes a fuel instead, and has no answer when that runs out.
- **real exp** : `(Real) -> Real`. real exp(x) is eˣ as a Real, exactly: real digits(real exp(1), 50) gives fifty decimals of e. It asks x for just the precision its answer needs.
- **real log** : `(Real) -> Real`. real log(x) is the natural log of x as a Real, exactly, for x above 0: real log(real exp(x)) is x. x below 0, or too close to 0 to tell, is an error when the log is worked out.
- **real sin** : `(Real) -> Real`. real sin(x) is the sine of x as a Real, exactly: real sin(real pi()) is as close to 0 as asked. Far from 0, x is asked to more places, enough to take off the multiples of 2π.
- **real cos** : `(Real) -> Real`. real cos(x) is the cosine of x as a Real, exactly: real cos(real pi()) is −1 to as many places as asked.
- **square root** : `(Algebraic) -[Choice]-> Algebraic`. The positive square root, exactly: square root(2) is √2, the root of x² − 2 between 1 and 2. No answer (Choice) for a negative number.
- **root** : `(Algebraic, Int) -[Choice]-> Algebraic`. The real k-th root: root(8, 3) is 2, root(2, 2) is √2. For an even k the positive one, and no answer (Choice) for a negative number.
- **divide** : `(Algebraic, Algebraic) -[Choice]-> Algebraic`. a ÷ b exactly. No answer (Choice) when b is 0.
- **algebraic fraction parts** : `(Algebraic) -[Choice]-> (Int, Int)`. An Algebraic number's top and bottom in lowest terms, when it is a fraction; no answer (Choice) for √2. algebraic as fraction gives the Rational.
- **digits** : `(Algebraic, Int) -> Text`. The first n digits after the point, cut off, worked out exactly: digits(√2, 5) is "1.41421". As many as asked for. A negative one starts with −, the minus sign, where show writes the hyphen - that read number reads.
- **as float64** : `(Algebraic) -> Float64`. The nearest Float64.
- **show** : `(Algebraic) -> Text`. An Algebraic number as text: 2 or 1/3 when it is a fraction, √2 or −√2 for those, else its first ten digits and an ellipsis.
- **sin** : `(Float64) -> Float64`. Sine of a Float64 angle in radians: what Trig's sin is at Float64. Not offered on its own: sin is.
- **cos** : `(Float64) -> Float64`. Cosine of a Float64 angle in radians: what Trig's cos is at Float64. Not offered on its own: cos is.
- **tan** : `(Float64) -> Float64`. Tangent of a Float64 angle in radians: what Trig's tan is at Float64. Not offered on its own: tan is.
- **exp** : `(Float64) -> Float64`. e to the power x, for a Float64: what Trig's exp is at Float64. Not offered on its own: exp is.
- **log** : `(Float64) -[Choice]-> Float64`. The natural logarithm of a Float64 (the debugging effect is Log, a different thing): what Trig's log is at Float64. Not offered on its own: log is.
- **add** : `(Float64, Float64) -> Float64`. a + b for Float64s: what the generic + is at Float64.
- **subtract** : `(Float64, Float64) -> Float64`. a − b for Float64s: what the generic − is at Float64.
- **multiply** : `(Float64, Float64) -> Float64`. a · b for Float64s: what the generic · is at Float64.
- **negate** : `(Float64) -> Float64`. −a for a Float64: what the generic − is at Float64.
- **less than** : `(Float64, Float64) -> Bool`. a < b for Float64s: what the generic < is at Float64.
- **add** : `(Int, Int) -> Int`. a + b for Ints: what the generic + is at Int. Ints never overflow.
- **subtract** : `(Int, Int) -> Int`. a − b for Ints: what the generic − is at Int.
- **multiply** : `(Int, Int) -> Int`. a · b for Ints: what the generic · is at Int.
- **negate** : `(Int) -> Int`. −a for an Int: what the generic − is at Int.
- **less than** : `(Int, Int) -> Bool`. a < b for Ints: what the generic < is at Int.
- **add** : `(Algebraic, Algebraic) -> Algebraic`. a + b for Algebraic numbers, exactly: what the generic + is at Algebraic.
- **subtract** : `(Algebraic, Algebraic) -> Algebraic`. a − b for Algebraic numbers, exactly: what the generic − is at Algebraic.
- **multiply** : `(Algebraic, Algebraic) -> Algebraic`. a · b for Algebraic numbers, exactly: √2 · √2 is 2. What the generic · is at Algebraic.
- **negate** : `(Algebraic) -> Algebraic`. −a for an Algebraic number: what the generic − is at Algebraic.
- **less than** : `(Algebraic, Algebraic) -> Bool`. a < b for Algebraic numbers. It always answers: two different algebraic numbers can always be told apart.
- **algebraic fraction** : `(Int, Int) -> Algebraic`. top/bottom as an Algebraic number: what a literal at Algebraic becomes. Not offered: as algebraic is.
- **add** : `(Real, Real) -> Real`. a + b for Reals, exactly: what the generic + is at Real.
- **subtract** : `(Real, Real) -> Real`. a − b for Reals, exactly: what the generic − is at Real.
- **multiply** : `(Real, Real) -> Real`. a · b for Reals, exactly: what the generic · is at Real.
- **negate** : `(Real) -> Real`. −a for a Real: what the generic − is at Real.
- **real fraction** : `(Int, Int) -> Real`. top/bottom as a Real: what a literal at Real becomes. Not offered: as real is.

## Natural numbers

Nat is the natural numbers as data: zero, or succ(n), one more than n. A program matches and folds on a Nat as on any data, so a definition says what it computes the mathematical way, and the compiler stores each Nat as an Int: zero is 0, succ adds one, a match tests for 0, a fold is a loop, and add and multiply are Int's + and ·. natural and integer go between Nat and Int. A number written where a Nat goes is that Nat. An Int matches as data too, by its sign: from(n) is n and minus one minus(n) is −1 − n, each with a Nat n. A program can write a representation of its own for Nat (REPRESENTATIONS.md), and the compiler weighs it beside these.

- **Nat** (type) (numbers module). A natural number, 0, 1, 2 and on: zero, or succ(n), one more than a natural number n. A program matches and folds on it as written; the compiler stores it as an Int, where succ adds one and a fold is a loop, unless a program's own representation is cheaper for what it does.
- **natural** : `(Int) -> Nat` (numbers module). The Int i as a natural number: succ applied i times to zero, and zero for an i below 0.
- **integer** : `(Nat) -> Int` (numbers module). The natural number n as an Int: how many succs it has.
- **add** : `(Nat, Nat) -> Nat` (numbers module). a + b for natural numbers: succ applied to b once for each succ of a. Stored as Ints, it is Int's +.
- **multiply** : `(Nat, Nat) -> Nat` (numbers module). a × b for natural numbers: b added once for each succ of a. Stored as Ints, it is Int's ·.
- **Int as data** (type) (numbers module). An Int as data: from(n) is the natural number n, and minus one minus(n) is −1 − n, so every Int is one of the two, once. A match on an Int with these cases splits it by sign and gives a Nat: match d with from(k) → k steps up, minus one minus(k) → succ(k) steps down. A value of it is an Int.

## True and false, sameness and order

- **Bool** (type). true or false. `if c then a else b` is a match on a Bool.
- **and** : `(Bool, Bool) -> Bool`. Both true.
- **or** : `(Bool, Bool) -> Bool`. Either true.
- **not** : `(Bool) -> Bool`. true becomes false and false true.
- **equal** : `(a, a) -> Bool`. Whether two values are the same: numbers, text, and data made of them. Functions can't be compared.
- **compare** : `(a, a) -> Order`. How two values are ordered: before, same or after. Float64s by value, exactly (as equal compares them); text alphabetically; cases in the order their type lists them; then field by field, so a list goes item by item; a shorter array before a longer one. sort, maps and sets use it.
- **Order** (type). What compare answers: before, same or after.
- **show** : `(a) -> Text`. Any plain value as text, the way it would be written: show([1, 2]) is "[1, 2]". Every number type shows as its number: a fraction 1/3, a Fixed by show fixed's digits, an Extended as its number or +∞ and −∞.
- **case name** : `(a) -> Text`. The name of the case the value was made by, as text: case name(some(3)) is "some", case name([]) is "nil". A number or a text was made by no case and gives "".
- **Shown** (type). An interface: how a type's values show as text. show any shows a value of a type that implements it through its as shown, so a type of your own shows its own way with a definition of type Shown T. Rational, Complex and Fixed do (the prelude's).

## Text

Text is a string of characters (Unicode code points). Positions count from 0. Text from the world comes in Normalization Form C, so "é" is one character however it was typed; normalized does the same for text you build. Text has the one <, alphabetical (comes before), so at most, smaller, larger and the rest take Text too; it has no + − ·.

- **join text** : `(Text, Text) -> Text`. Two texts one after the other.
- **length** : `(Text) -> Int`. How many characters a text has.
- **slice** : `(Text, Int, Int) -> Text`. The characters from position from up to (not including) to, counting from 0. A position before the text is its start and one past it its end; none when to isn't after from.
- **characters** : `(Text) -> List Text`. The text as a list of its characters.
- **split** : `(Text, Text) -> List Text`. The pieces of a text between each occurrence of a separator, one more than there are occurrences: split("", ",") is [""]. By "" it is the text's characters.
- **join all** : `(List Text, Text) -> Text`. The texts with a separator between each two.
- **find** : `(Text, Text) -[Choice]-> Int`. Each position where part occurs in the text: several answers, or none (Choice). "" occurs before each character and at the end.
- **comes before** : `(Text, Text) -> Bool`. Whether one text comes before another alphabetically (by character code).
- **character code** : `(Text) -[Choice]-> Int`. The character's number (its Unicode code point). No answer unless the text is one character.
- **character** : `(Int) -[Choice]-> Text`. The character with this number. No answer when there's none.
- **read float64** : `(Text) -[Choice]-> Float64`. The Float64 a text spells: read float64("30.5") is 30.5, and "-2", ".5" and "1e-3" read too, and so does a fraction as show writes it, "1/3" (not as a Float64). No answer for anything else, or for a number too big for a Float64. (read whole number reads an Int.)
- **normalized** : `(Text) -> Text`. The text in Unicode Normalization Form C: "e" with a combining accent becomes the one character "é". Text from the world (a file, a fetch, a line typed in, a page's field) already is; text built from pieces may not be, so normalize before comparing it.
- **graphemes** : `(Text) -> List Text`. The text as a reader sees its characters (extended grapheme clusters, UAX #29): a flag, an emoji with a skin tone, or "e" with a combining accent is one item. Cut text for a screen on these; characters and length count code points, which slicing uses.
- **grapheme count** : `(Text) -> Int`. How many characters a reader sees: the length of graphemes(t). "👍🏽" is 1, where length says 2.
- **uppercase** : `(Text, Locale) -> Text`. The text in capitals as its language writes them: uppercase("istanbul", locale("tr")) is "İSTANBUL", and in English "ISTANBUL". For identifiers, hex and protocols, ascii uppercase changes a to z only.
- **lowercase** : `(Text, Locale) -> Text`. The text in small letters as its language writes them: lowercase("I", locale("tr")) is "ı". For identifiers and protocols, ascii lowercase changes A to Z only.
- **collate** : `(Text, Text, Locale) -> Order`. Which of two texts comes first in a language's order for people, as an Order: collate("çay", "dağ", locale("tr")) is before. collated(locale) makes one to give sort with.
- **Locale** (type). A language, as a BCP 47 tag: locale("tr"), locale("en-GB"). What depends on the language takes one, so it is the same on every machine: uppercase(text, locale), lowercase(text, locale). A tag that can't be read means the root locale.
- **starts with** : `(Text, Text) -> Bool`. Whether the text begins with this: starts with("# notes", "#") is true. Every text starts with "".
- **ends with** : `(Text, Text) -> Bool`. Whether the text ends with this: ends with("page.md", ".md") is true. Every text ends with "".
- **contains text** : `(Text, Text) -> Bool`. Whether the part occurs somewhere in the text: contains text("to do list", "do") is true. Every text contains "". (contains is a list's.)
- **after prefix** : `(Text, Text) -[Choice]-> Text`. The text without the prefix it starts with: after prefix("r7", "r") is "7". No answer when it doesn't start with it (Choice), so first(after prefix(w, "#"), else w) reads a tag or keeps the word.
- **is digit** : `(Text) -> Bool`. Whether this is one of the characters 0 to 9.
- **is letter** : `(Text) -> Bool`. Whether this is one of the English letters a to z or A to Z (other alphabets' letters aren't, yet).
- **ascii lowercase** : `(Text) -> Text`. The text with A to Z made a to z, everything else as it was (for identifiers, hex and protocols; people's text goes through lowercase(text, locale)): ascii lowercase("Hello, World") is "hello, world".
- **ascii uppercase** : `(Text) -> Text`. The text with a to z made A to Z, everything else as it was (for identifiers, hex and protocols; people's text goes through uppercase(text, locale)): ascii uppercase("Hello") is "HELLO".
- **repeated** : `(Text, Int) -> Text`. The text written this many times over: repeated("ab", 3) is "ababab". 0 times, or fewer, is "".
- **padded start** : `(Text, Int, Text) -> Text`. The text with fill put in front until it is this wide: padded start("7", 3, "0") is "007". A text already as wide is as it was; a fill of several characters is cut where the width ends, and a fill of "" adds nothing.
- **padded end** : `(Text, Int, Text) -> Text`. The text with fill put after it until it is this wide: padded end("ab", 4, ".") is "ab..". For columns of text.
- **spaced** : `(Text) -> Text`. The text with a space either side: spaced("+") is " + ". Run backwards (inverse) it reads the text with any spaces around it, or none.
- **optional parens** : `(Bool, Text) -> Text`. The text in parentheses when needed, else as it is. Run backwards it reads the text bare (when not needed) or in parentheses, any number of matched pairs, so a printer that leaves out the ones it needn't print still reads them.
- **collated** : `(Locale) -> (Text, Text) -> Order`. People's order for text in a language (the Unicode Collation Algorithm with that language's rules): Turkish puts ç after c and ğ after g, German ä with a. Give it to sort with. It never changes compare or <, which stay code-point order.
- **sort collated** : `(List a, (a) -[e]-> Text, Locale) -[e]-> List a`. The list sorted by each item's name in the locale's order, as sort with(list, (a, b) => collate(name(a), name(b), locale)) sorts it: sort collated(files, (f) => f.name, my locale()). Items with the same name keep their order. On C and WebAssembly each name's weights are worked out once.

## Lists and pairs

A list is written [1, 2, 3]. There are no loops: map, keep and for each go through a list, and fold (a construct, not a function) walks any data.

- **list of** : `(a) -> List a`. A list written out: list of(1, 2, 3) is [1, 2, 3], one input per item, in order.
- **unit parts** : `(a) -> List a`. A record of Float64s' basis: one record per field, 1 in that field and 0 in the rest, in field order. Only the type matters, so unit parts(1) at a multivector type is its basis, which is how clifford algebra([1, 1, 1, 0]) needs only the signature. Written out before anything runs, at the type it is used at.
- **List** (type). A list: nil (empty), or cons(head, tail), an item in front of a list. [1, 2, 3] is how one is written.
- **Unit** (type). The type with one value, unit: what an action that only does something gives back.
- **Tuple2** (type). 2 values side by side, shown (A, B): the inputs or the results of a function as one value. A function of 2 inputs given one tuple takes it apart, so f(p) is f(x, y) when p is a tuple of them.
- **Tuple3** (type). 3 values side by side, shown (A, B, C): the inputs or the results of a function as one value. A function of 3 inputs given one tuple takes it apart, so f(p) is f(x, y, z) when p is a tuple of them.
- **Tuple4** (type). 4 values side by side, shown (A, B, C, D): the inputs or the results of a function as one value. A function of 4 inputs given one tuple takes it apart, so f(p) is f(x, y, z, u) when p is a tuple of them.
- **Tuple5** (type). 5 values side by side, shown (A, B, C, D, E): the inputs or the results of a function as one value. A function of 5 inputs given one tuple takes it apart, so f(p) is f(x, y, z, u, v) when p is a tuple of them.
- **Tuple6** (type). 6 values side by side, shown (A, B, C, D, E, F): the inputs or the results of a function as one value. A function of 6 inputs given one tuple takes it apart, so f(p) is f(x, y, z, u, v, w) when p is a tuple of them.
- **Tuple7** (type). 7 values side by side, shown (A, B, C, D, E, F, G): the inputs or the results of a function as one value. A function of 7 inputs given one tuple takes it apart, so f(p) is f(x, y, z, u, v, w, s) when p is a tuple of them.
- **Tuple8** (type). 8 values side by side, shown (A, B, C, D, E, F, G, H): the inputs or the results of a function as one value. A function of 8 inputs given one tuple takes it apart, so f(p) is f(x, y, z, u, v, w, s, t) when p is a tuple of them.
- **map** : `(List a, (a) -[e]-> b) -[e]-> List b`. The list of f(item) for each item, in the same order.
- **for each** : `(List a, (a) -[e]-> b) -[e]-> Unit`. Runs the action on each item of the list in turn, for what it does (prints, writes a cell).
- **keep** : `(List a, (a) -[Choice, e]-> Bool) -[e]-> List a`. filter, written as a choice: pick any item, fail unless it passes, collect what's left with all.
- **length** : `(List a) -> Int`. How many items the list has.
- **sum** : `(List a) -> a where a is a Number`. The numbers of the list added up, for every number type as + is (Float64s, Ints, Rationals, …); 0 for an empty list.
- **append** : `(List a, List a) -> List a`. The items of the first list, then the items of the second.
- **flatten** : `(List (List a)) -> List a`. The lists one after another, as one list: flatten([[1, 2], [], [3]]) is [1, 2, 3].
- **flat map** : `(List a, (a) -[e]-> List b) -[e]-> List b`. The lists f gives for each item, one after another: flat map([1, 2], (x) => [x, x]) is [1, 1, 2, 2]. map, then flatten.
- **reverse** : `(List a) -> List a`. The list back to front.
- **sort** : `(List a) -> List a`. The list in order: numbers by value, text alphabetically (by code point), cases in the order their type lists them, then field by field (compare). A merge sort (von Neumann, 1945), bottom-up so it surely finishes: n log n steps.
- **sort by** : `(List a, (a) -[e]-> b) -[e]-> List a`. The list in the order of key(item), by compare: sort by(roads, length of) puts the shortest first, sort by(rows, (r) → −amount of(r)) the largest. Items with the same key keep their order (a stable sort; Python's key=, Haskell's sortOn). n log n steps; key is called once for each item, in order.
- **sort with** : `(List a, (a, a) -[e]-> Order) -[e]-> List a`. The list in the order order(a, b) gives, an Order: sort with(names, collated(locale("tr"))) sorts names as Turkish does. Items the order calls the same keep their order (stable). n log n steps.
- **item at** : `(List a, Int, a) -> a`. The item at a position, counting from 0, or `otherwise` when the list has none there: item at([a, b, c], 1, z) is b, item at([a], 5, z) is z. n steps.
- **replace at** : `(List a, Int, a) -> List a`. The list with the item at a position, counting from 0, replaced by `by`; the list as it was when it has no item there. n steps.
- **take** : `(List a, Int) -> List a`. The first count items: take([a, b, c], 2) is [a, b]; a list with fewer gives them all, and a count of 0 or less none. count steps.
- **drop** : `(List a, Int) -> List a`. The items after the first count: drop([a, b, c], 2) is [c]; a list with fewer gives [], and a count of 0 or less the whole list. count steps.
- **zipped** : `(List a, List b) -> List (a, b)`. The two lists' items side by side, as tuples, as long as the shorter: zipped([1, 2, 3], ["a", "b"]) is [(1, "a"), (2, "b")].
- **numbered** : `(List a) -> List (Int, a)`. Each item with its position, counting from 0: numbered(["a", "b"]) is [(0, "a"), (1, "b")].
- **neighbours** : `(List a, (a) -[e]-> b, Float64) -[e]-> List (List Int)`. Each item's neighbours: the positions of the other items whose places are within reach of its own, smallest first. Places are points (any record of Float64s). Every pair is compared as written; the compiler may find them by a grid or a tree instead, which give the same lists.
- **within reach** : `(List a, (a) -[e]-> b, (a) -[e]-> Float64, b) -[e]-> List a`. The items that reach here: those whose place is within their own reach of it, in the list's order. Places are points (any record of Float64s). Every item is compared as written; the compiler may find them by a grid over the places instead, which gives the same list.
- **copies** : `(Int, a) -> List a`. A list of count copies of the item: copies(3, 0) is [0, 0, 0], and [] for 0 or fewer. (repeated is Text's.)
- **all pass** : `(List a, (a) -[e]-> Bool) -[e]-> Bool`. Whether every item passes the test; true for an empty list. Stops at the first that doesn't.
- **any pass** : `(List a, (a) -[e]-> Bool) -[e]-> Bool`. Whether some item passes the test; false for an empty list. Stops at the first that does.
- **first where** : `(List a, (a) -[e]-> Bool) -[e]-> Optional a`. The first item that passes the test, or none: first where([3, 8, 9], (x) ↦ x > 5) is some(8).
- **position of** : `(List a, a) -> Optional Int`. Where the item first is in the list, from 0, or none: position of(["a", "b"], "b") is some(1).
- **contains** : `(List a, a) -> Bool`. Whether the item is in the list: contains([1, 2], 2) is true. (has is a Set's.)
- **largest of** : `(List a) -> Optional a where a has <`. The largest item by <, or none for an empty list: largest of([3, 9, 4]) is some(9).
- **smallest of** : `(List a) -> Optional a where a has <`. The smallest item by <, or none for an empty list: smallest of([3, 9, 4]) is some(3).
- **inserted at** : `(List a, Int, a) -> List a`. The list with the item put in at the position, the items from there on moved one later: inserted at([1, 3], 1, 2) is [1, 2, 3]. Before the list it goes first, past it last.
- **case of** : `(a, List (a, () -[e]-> b), () -[e]-> b) -[e]-> b`. The first case whose key equals key, run, or otherwise when none does: case of(name, [("add", () ↦ 1), ("jump", () ↦ 2)], () ↦ 0). Any plain data is a key.
- **position where** : `(List a, (a) -[e]-> Bool) -[e]-> Optional Int`. The position of the first item that passes the test, counting from 0, as some(position): position where([3, 8, 5], (x) ↦ 4 < x) is some(1); none when no item passes.
- **show numbers** : `(List Float64) -> Text`. A fold that prints. Run backwards it unfolds, so it parses.
- **empty array** : `() -> Array a`. An array with no items.
- **array of** : `(List a) -> Array a`. The array of a list's items, in order.
- **items of array** : `(Array a) -> List a`. An array's items as a list, in order: what an array stands for.
- **array length** : `(Array a) -> Int`. How many items an array has, in constant time.
- **item at** : `(Array a, Int) -[Choice]-> a`. The item at a position, counting from 0, in constant time. No answer when the position is outside the array.
- **push** : `(Array a, a) -> Array a`. The array with one more item at the end. A copy: the compiler may add in place when nothing else holds the array.
- **first of array** : `(Array a) -[Choice]-> a`. The array's first item; none of an empty array.
- **front of array** : `(Array a) -> Optional (a, Array a)`. The array's first item and the rest of it, as an Option: some((item, rest)), or none of an empty array. Run backwards, the array made from them.
- **rest of array** : `(Array a) -> Array a`. The array without its first item; an empty array stays empty. It shares the items rather than copying them.
- **slice of array** : `(Array a, Int, Int) -> Array a`. Some of the array's items: from a position, so many of them, each clamped to the array. It shares the items rather than copying them, unless a few are taken from a big array.
- **push front** : `(Array a, a) -> Array a`. The array with one more item at the front. Compiled JS writes into free room before the items when nothing else has taken it.
- **first of array if any** : `(Array a) -> Optional a`. The array's first item as an Option: some(item), or none of an empty array. No Choice, so nothing searches around it.
- **replace in array** : `(Array a, Int, a) -> Array a`. The array with the item at this position replaced; as it was when it has no item there. A copy: the compiler may write in place when nothing else holds the array.
- **sorted array** : `(Array a) -> Array a`. The array's items in compare's order, equal ones in the order they were.

## Maps and sets

A map is kept sorted by key in compare's order, so two maps with the same entries are equal and print the same, whatever order they were built in. Keys are exact: two Float64 keys are one key only when they are the same Float64.

- **Map** (type). A map from keys to values, kept sorted by key with no key twice. Build one with empty map, as map or put (its constructor map of is private to the library, which keeps the rule); read it with value at.
- **empty map** : `Map a b`. The map with no entries.
- **as map** : `(List (a, b)) -> Map a b`. The map of a list of (key, value) tuples; when a key comes twice, the later one wins. Keys are kept in compare's order, so a map has one spelling and folds go in key order (Haskell's Data.Map, Rust's BTreeMap).
- **put** : `(Map a b, a, b) -> Map a b`. The map with key holding value, in place of what it held.
- **update at** : `(Map a b, a, b, (b) -[e]-> b) -[e]-> Map a b`. The map with key holding change(what it held), or change(default) when it held nothing: one walk, where put(m, k, change(first(value at(m, k), default))) looks the key up twice. Counting is update at(counts, word, 0, partially(add, 1)). Haskell's Data.Map alter and Rust's entry API are the same job.
- **value at** : `(Map a b, a) -[Choice]-> b`. What key holds; no answer when the map hasn't got it, so first(value at(m, k), else d) gives a default.
- **remove key** : `(Map a b, a) -> Map a b`. The map without key.
- **has key** : `(Map a b, a) -> Bool`. Whether the map holds key.
- **merge maps** : `(Map a b, Map a b) -> Map a b`. The entries of both maps; where both hold a key, the second's value wins.
- **keys of** : `(Map a b) -> List a`. The keys, in order.
- **values of** : `(Map a b) -> List b`. The values, in the order of their keys.
- **entries of** : `(Map a b) -> List (a, b)`. The entries as (key, value) tuples, in key order.
- **map size** : `(Map a b) -> Int`. How many keys the map holds.
- **smallest key** : `(Map a b) -[Choice]-> a`. The map's smallest key, in compare's order; no answer when the map is empty. value at(m, smallest key(m)) is what it holds.
- **largest key** : `(Map a b) -[Choice]-> a`. The map's largest key, in compare's order; no answer when the map is empty.
- **empty table** : `() -> Table a b`. A hash table with no entries: how a map is stored when the compiler sees that every map has one holder (C63b). Programs say Map; the compiler picks this.
- **table put** : `(Table a b, a, b) -> Table a b`. The table with the key's value set. It changes the table itself, so the compiler uses it only where nobody can see the table before the change.
- **table remove** : `(Table a b, a) -> Table a b`. The table without the key, changed in place like put.
- **table has** : `(Table a b, a) -> Bool`. Whether the table has the key.
- **table size** : `(Table a b) -> Int`. How many keys the table has.
- **table value at** : `(Table a b, a) -[Choice]-> b`. The key's value, or no answer when the table doesn't have the key.
- **table entries** : `(Table a b) -> List (a, b)`. The table's entries as (key, value) tuples, in compare's order of their keys: the map it stands for.
- **table keys list** : `(Table a b) -> List a`. The table's keys, in compare's order: the map's `keys of`, with no pair made for each entry.
- **empty hash set** : `() -> Hash set a`. A hash set with no items: how a set is stored when the compiler sees that every set has one holder (C63d). Programs say Set; the compiler picks this.
- **hash set add** : `(Hash set a, a) -> Hash set a`. The set with the item in it. It changes the set itself, so the compiler uses it only where nobody can see the set before the change.
- **hash set remove** : `(Hash set a, a) -> Hash set a`. The set without the item, changed in place like add.
- **hash set has** : `(Hash set a, a) -> Bool`. Whether the set has the item.
- **hash set size** : `(Hash set a) -> Int`. How many items the set has.
- **hash set items** : `(Hash set a) -> List a`. The set's items in compare's order: the set it stands for.
- **Set** (type). A set of items, kept sorted with none twice. Build one with empty set, as set or add item (its constructor set of is private to the library, which keeps the rule).
- **empty set** : `Set a`. The set with no items.
- **as set** : `(List a) -> Set a`. The set of a list's items: in compare's order, each once.
- **add item** : `(Set a, a) -> Set a`. The set with item in it.
- **remove item** : `(Set a, a) -> Set a`. The set without item.
- **has item** : `(Set a, a) -> Bool`. Whether the set has item.
- **set union** : `(Set a, Set a) -> Set a`. The items in either set.
- **set intersection** : `(Set a, Set a) -> Set a`. The items in both sets.
- **set difference** : `(Set a, Set a) -> Set a`. The items of the first set that aren't in the second.
- **items of** : `(Set a) -> List a`. The items, in order.
- **set size** : `(Set a) -> Int`. How many items the set has.
- **smallest item** : `(Set a) -[Choice]-> a`. The set's smallest item, in compare's order; no answer when the set is empty, so first(smallest item(s), else d) gives a default. Nearest first in a set of pair(distance, place).
- **largest item** : `(Set a) -[Choice]-> a`. The set's largest item, in compare's order; no answer when the set is empty.
- **grow** : `(Set a, Set a, (a) -[e]-> List a) -[e]-> Set a`. The least set holding start and closed under more: with an item, the items more gives of it, as long as universe has them. grow(nodes, as set([a]), (x) ↦ neighbours of x) is the nodes reached from a. It ends within set size(universe) rounds, so it can't run forever (Kleene's and Knaster and Tarski's least fixed point, on a finite set).
- **settled** : `(List Float64, (List Float64) -[Choice, e]-> List Float64, Float64) -[Choice, e]-> List Float64`. A list x with step(x) within tolerance of x (the sum of its parts' differences), reached by running step from start. It reads the rate q at which steps shrink off its first rounds (half way from the largest it sees to 1), counts the rounds it needs from q (Banach's bound), and stops once the step size d has d · q / (1 − q) ≤ tolerance. No answer when the steps don't shrink, or a later step shrinks by less than q, so it never runs forever. q is an estimate, so the answer is near a fixed point but not certainly within tolerance of it, and no answer may mean no fixed point or only a step slower than q. When a step's rate is known, as PageRank's damping is, settled by is given it, and its answer is within tolerance of the true fixed point.
- **settled by** : `(List Float64, (List Float64) -[Choice, e]-> List Float64, Float64, Float64) -[Choice, e]-> List Float64`. settled with the rate given: each step is at most rate times the one before (0 ≤ rate < 1). No answer when a step breaks that.
- **Pool** (type). A collection that gives out its own keys: an item added gets a key, and the key finds it until it is removed. It means a Map of numbered items and the next number, so a key is never given out twice and an old key finds nothing. The compiler may keep it in slots used again, each holding its item's number (as game engines keep their entities); its choices say which.
- **Pool key** (type). A key a pool gave out: the number of the item it was given for.
- **empty pool** : `Pool a`. A pool with nothing in it. added to pool puts an item in and next key, asked just before, is the key it gets.
- **next key** : `(Pool a) -> Pool key`. The key the next item added to the pool will get: one no item has had before.
- **added to pool** : `(Pool a, a) -> Pool a`. The pool with the item put in; next key, asked just before, is its key.
- **pool item** : `(Pool a, Pool key) -[Choice]-> a`. The item a key was given for; no answer when it was removed.
- **replaced in pool** : `(Pool a, Pool key, a) -> Pool a`. The pool with the item under the key replaced, the key still finding it; the pool as it is when the key finds nothing.
- **removed from pool** : `(Pool a, Pool key) -> Pool a`. The pool without the item under the key. The key and every copy of it find nothing from now on.
- **pool size** : `(Pool a) -> Int`. How many items the pool holds.
- **pool keys** : `(Pool a) -> List Pool key`. The keys of the pool's items, in the order the items were added.
- **pool items** : `(Pool a) -> List a`. The pool's items, in the order they were added.
- **updated in pool** : `(Pool a, (a) -[e]-> b) -[e]-> Pool b`. The pool with each item changed by f; every item keeps its key.
- **kept in pool** : `(Pool a, (a) -[e]-> Bool) -[e]-> Pool a`. The pool with only the items that pass the test; the others are removed, and their keys find nothing.

## Queues

A Queue gives its items back first in, first out; a Priority queue gives back the item with the lowest priority, and of two with one priority the one added first. Both keep their size, and neither walks itself to add or take.

- **Queue** (type). Items in the order they came: queued adds at the back, front of and dequeued take from the front. Its size is kept, so counting doesn't walk it. It is held as two lists, so = and compare say how it was made as well as what it holds: a queue of([1, 2]) and the same items queued one at a time may differ. Compare their queue items.
- **empty queue** : `Queue a`. A queue with nothing in it. queued adds at the back, front of and dequeued take from the front: first in, first out.
- **queue of** : `(List a) -> Queue a`. A queue of the items, the first item at the front.
- **queued** : `(Queue a, a) -> Queue a`. The queue with the item added at the back. Doesn't walk the queue.
- **front of** : `(Queue a) -[Choice]-> a`. The item at the front of the queue, the one queued longest ago; no answer when it's empty.
- **dequeued** : `(Queue a) -[Choice]-> Queue a`. The queue without its front item; no answer when it's empty. Taking every item in turn walks each once.
- **queue size** : `(Queue a) -> Int`. How many items the queue holds. Kept, not counted.
- **queue items** : `(Queue a) -> List a`. The queue's items, front first.
- **Priority queue** (type). Items by priority, lowest first: prioritized adds one, soonest and without soonest take it. Two with one priority leave in the order they were added. A simulation's event list. It is held as a tree whose shape depends on what was added and taken, so = and compare may tell apart two that hold the same. Compare their priority queue items.
- **empty priority queue** : `Priority queue a b`. A priority queue with nothing in it: prioritized adds an item with a priority, and soonest is the one with the lowest priority (in compare's order), of those the one added first.
- **priority queue of** : `(List (a, b)) -> Priority queue a b`. A priority queue of (priority, item) pairs, added in the list's order: priority queue of([(2.5, "b"), (1.0, "a")]).
- **prioritized** : `(Priority queue a b, a, b) -> Priority queue a b`. The queue with the item added at that priority. Two items may share a priority; they leave in the order they were added. A simulation's events: prioritized(events, now + delay, arrival(p)).
- **soonest** : `(Priority queue a b) -[Choice]-> (a, b)`. The (priority, item) with the lowest priority, the earliest added of those; no answer when the queue is empty.
- **without soonest** : `(Priority queue a b) -[Choice]-> Priority queue a b`. The queue without its soonest item; no answer when it's empty. first(soonest(q), else …) and without soonest(q) are one simulation step.
- **priority queue size** : `(Priority queue a b) -> Int`. How many items the priority queue holds.
- **priority queue items** : `(Priority queue a b) -> List (a, b)`. The queue's (priority, item) pairs, soonest first.

## State

A value a computation reads and replaces as it goes, answered by a handler written in the language: with state gives the action's value and the last state.

- **State** (type). A value a computation reads with get state and replaces with put state as it goes; with state(initial, action) answers both and gives the action's value and the last state.
- **with state** : `(a, () -[State a, e]-> b) -[e]-> (b, a)`. Runs the action with get state and put state answered, starting from initial, and gives (its value, the last state): with state(0, () ↦ put state(get state() + 1)) is ((), 1).
- **change state** : `((a) -[State a, e]-> a) -[State a, e]-> Unit`. Puts f(the state) as the state: change state((n) ↦ n + 1).
- **Open file** (type). An effect: what a file kept open by with open file answers inside it. next line() is the file's next line without its line break, none at the end; write line(text) adds text and a line break at its end; next bytes(count) gives the next count bytes from the same place (fewer at the end, none after it) and add bytes(bytes) adds them at its end. Nothing else can answer it, and outside with open file nothing does, so a file is never used after it is closed.
- **Kept files** (type). The files with open file keeps open, a world effect the runtime answers around main. Its operations are private to the library, so a program never holds an open file: it shows in with open file's type, as Files does in read file's.
- **with open file** : `(Text, () -[Abort, Kept files, Open file, e]-> a) -[Abort, Kept files, e]-> a`. Runs body with the file at path kept open: next line() is its next line (none at the end), from its start, and write line(text) adds a line at its end; next bytes(count) and add bytes(bytes) do the same with bytes, read from the same place; the file is made if it isn't there. It is closed once when body ends, however it ends, so a file is never left open or used after closing: with open file("log.txt", () => write line("started")). Aborts if the file can't be opened or written.

## Channels

A producer sends items and a consumer receives them; piped joins the two, and the producer runs only as far as the consumer asks.

- **Send** (type). Hands an item onward: piped(producer, consumer) answers it with the consumer's next receive.
- **Receive** (type). Asks for the next item: piped answers it with some(item) from the producer's next send, or none once the producer has finished.
- **piped** : `(() -[Send a, e]-> b, () -[Receive a, e]-> c) -[e]-> c`. Runs the consumer with each receive() answered by the producer's next send(item): some(item), or none once the producer has finished. The producer runs only as far as the consumer asks.

## Matrices

A Matrix of any size holds its items row by row. Sums, products and a matrix times a vector work for every number type and stop with both sizes when they don't fit; solved finds x with m·x = b at Float64. Mat2 to Mat4 are the fixed-size ones geometry uses.

- **Matrix** (type) (numbers module). A matrix of any size: its row and column counts and its items row by row. Built with matrix of rows; a size mismatch stops the program and names both sizes, as the size isn't in the type.
- **LU factors** (type) (numbers module). A square matrix's Gaussian elimination, done once by factored and kept: the pivots in the order taken, each pivot's row of U and the multiples taken off the rows below. solved with uses it to solve the matrix for any vector.
- **matrix of rows** : `(List (List a)) -[Abort]-> Matrix a` (numbers module). The matrix with these rows: matrix of rows([[1, 2, 3], [4, 5, 6]]) is 2 × 3. Rows of different lengths stop the program.
- **matrix rows** : `(Matrix a) -> List (List a)` (numbers module). The matrix's rows, each a list, top to bottom.
- **row count** : `(Matrix a) -> Int` (numbers module). How many rows the matrix has.
- **column count** : `(Matrix a) -> Int` (numbers module). How many columns the matrix has.
- **matrix entry** : `(Matrix a, Int, Int) -[Choice]-> a` (numbers module). The item at a row and a column, counting from 0; no answer outside the matrix.
- **transposed** : `(Matrix a) -> Matrix a` (numbers module). The matrix flipped across its diagonal: row i is column i.
- **identity matrix** : `(Int) -> Matrix a where a is a Number` (numbers module). The size × size matrix with 1 on its diagonal and 0 elsewhere, for any number type.
- **matrix scaled** : `(Matrix a, a) -> Matrix a where a is a Number` (numbers module). Every item times the number.
- **matrix sum** : `(Matrix a, Matrix a) -[Abort]-> Matrix a where a is a Number` (numbers module). The two matrices added item by item. Different sizes stop the program, with both sizes.
- **matrix product** : `(Matrix a, Matrix a) -[Abort]-> Matrix a where a is a Number` (numbers module). The first matrix times the second: row by column, for any number type. The first's columns must be the second's rows, or the program stops with both sizes.
- **matrix times vector** : `(Matrix a, List a) -[Abort]-> List a where a is a Number` (numbers module). The matrix times the list as a column: one item per row. The list must have one item per column, or the program stops with both sizes.
- **solved** : `(Matrix Float64, List Float64) -[Choice, Abort]-> List Float64` (numbers module). The list x with matrix times vector(m, x) = b, for a square Float64 matrix, by Gaussian elimination with partial pivoting. No answer when the matrix is singular (a pivot is 0).
- **factored** : `(Matrix Float64) -[Choice, Abort]-> LU factors` (numbers module). A square Float64 matrix's LU factors, its Gaussian elimination with partial pivoting done once and kept, for solved with: factor once, then solve for many vectors. A singular matrix's factors have a 0 pivot, and solved with has no answer with them.
- **solved with** : `(LU factors, List Float64) -[Choice, Abort]-> List Float64` (numbers module). The list x with matrix times vector(m, x) = b, from m's factors (factored): the elimination solved does, done once for all the vectors solved this way. No answer when the matrix is singular (a pivot is 0).
- **determinant** : `(Matrix Float64) -[Abort]-> Float64` (numbers module). The determinant of a square Float64 matrix: 0 when it is singular. Other sizes stop the program.
- **inverted** : `(Matrix Float64) -[Choice, Abort]-> Matrix Float64` (numbers module). The inverse of a square Float64 matrix: matrix product(m, inverted(m)) is the identity. No answer when the matrix is singular.
- **least squares** : `(Matrix Float64, List Float64) -[Choice, Abort]-> List Float64` (numbers module). The x making matrix times vector(m, x) nearest the vector, by least squares, for a Float64 matrix with at least as many rows as columns: a line through points. No answer when the columns aren't independent.

## Tensors

A tensor is a shape, its axis lengths, and its items with the last axis changing fastest: tensor of([2, 3], [1, 2, 3, 4, 5, 6]) is 2 × 3. Any rank: [] is a single number, [n] a vector, [r, c] a matrix. Shapes are checked when the program runs, and a mismatch stops it and names both shapes. Tensors of any Number have + − · −x item by item (· is not the matrix product: that is contracted); different shapes stop the program.

- **Tensor** (type). A tensor of any rank: its shape (the axis lengths) and its items with the last axis changing fastest. Built with tensor of; a shape mismatch stops the program and names both shapes, as the shape isn't in the type yet.
- **tensor of** : `(List Int, List a) -[Abort]-> Tensor a`. The tensor with this shape and these items, the last axis changing fastest: tensor of([2, 3], [1, 2, 3, 4, 5, 6]) has rows [1, 2, 3] and [4, 5, 6]. Stops when the items don't fill the shape.
- **tensor of array** : `(List Int, Array a) -[Abort]-> Tensor a`. tensor of, its items an array: kept as they are, not copied. Stops when the items don't fill the shape.
- **tensor shape** : `(Tensor a) -> List Int`. A tensor's axis lengths: [2, 3] for a 2 × 3 one, [] for a single number.
- **tensor items** : `(Tensor a) -> List a`. A tensor's items, the last axis changing fastest.
- **tensor items array** : `(Tensor a) -> Array a`. The items as an array, the last axis changing fastest: the tensor's own, not copied.
- **rank** : `(Tensor a) -> Int`. How many axes a tensor has: 2 for a matrix, 1 for a vector, 0 for a single number.
- **tensor size** : `(Tensor a) -> Int`. How many items a tensor has: its axis lengths multiplied.
- **tensor entry** : `(Tensor a, List Int) -[Choice]-> a`. The item at an index, one position per axis from 0: tensor entry(t, [1, 2]) is row 1, column 2. No answer outside the shape.
- **tensor map** : `((a) -[e]-> b, Tensor a) -[e]-> Tensor b`. Each item through f, the shape kept.
- **tensor zip with** : `((a, b) -[Abort, e]-> c, Tensor a, Tensor b) -[Abort, e]-> Tensor c`. f of the two tensors' items at each index. Stops when their shapes differ, and says both.
- **reshaped** : `(Tensor a, List Int) -[Abort]-> Tensor a`. The same items read with another shape of the same size: a 2 × 3 tensor reshaped to [3, 2] or [6]. Stops when the sizes differ.
- **contracted** : `(Tensor a, Tensor a, List (Int, Int)) -[Abort]-> Tensor a where a is a Number`. The product of two tensors summed over each pair of axes in pairs, (axis of the first, axis of the second), of the same length; the axes left, the first's then the second's, are the result's (Einstein summation, numpy.einsum). Matrix product is contracted(a, b, [(1, 0)]), a dot product contracted(u, v, [(0, 0)]), the outer product contracted(a, b, []).
- **transposed by** : `(Tensor a, List Int) -[Abort]-> Tensor a where a is a Number`. The tensor with its axes reordered: axis order[k] becomes axis k. transposed by(m, [1, 0]) is a matrix's transpose.
- **traced** : `(Tensor a, Int, Int) -[Abort]-> Tensor a where a is a Number`. The sum over the diagonal of two axes of the same length: traced(m, 0, 1) is a square matrix's trace.

## Bytes

Bytes are a sequence of whole numbers from 0 to 255, for binary formats, files, hashes and the network. They mean their list of Ints, checked when made. utf8 of and text of utf8 turn text into its UTF-8 bytes and back.

- **Bytes** (type). A byte sequence: whole numbers from 0 to 255, made by bytes of (which checks each) or utf8 of. It means its list of Ints, read with byte items.
- **bytes of** : `(List Int) -[Abort]-> Bytes`. The bytes with these items, each a whole number from 0 to 255: bytes of([104, 105]) is the bytes of "hi". Stops when an item isn't a byte.
- **byte items** : `(Bytes) -> List Int`. The bytes as their list of Ints, each 0 to 255.
- **byte count** : `(Bytes) -> Int`. How many bytes there are.
- **byte at** : `(Bytes, Int, Int) -> Int`. The byte at a position counted from 0, or otherwise where there is none: byte at(utf8 of("hi"), 1, 0) is 105.
- **utf8 of** : `(Text) -> Bytes`. The text's UTF-8 bytes (RFC 3629): each character's code point in one to four bytes. utf8 of("é") is [195, 169].
- **text of utf8** : `(Bytes) -[Abort]-> Text`. The text UTF-8 bytes spell, the other way from utf8 of. Stops on bytes that aren't UTF-8: a following byte where a character starts, a character spelled in more bytes than it needs, or the bytes ending inside a character.
- **base64 of** : `(Bytes) -> Text`. The bytes as Base64 text (RFC 4648): every three bytes as four characters from A to Z, a to z, 0 to 9, + and /, with = filling the last group: base64 of(utf8 of("hi")) is "aGk=".
- **bytes of base64** : `(Text) -[Abort]-> Bytes`. The bytes a Base64 text holds, the other way from base64 of. The = at the end may be left out. Stops on a character Base64 hasn't, an = anywhere else, or a text cut short.
- **hex of** : `(Bytes) -> Text`. The bytes as hex text, two digits a byte: hex of(bytes of([0, 255])) is "00ff".
- **bytes of hex** : `(Text) -[Abort]-> Bytes`. The bytes a hex text holds, two digits a byte in either case. Stops on anything else.

## JSON

Json is JSON's values as data: null, a Bool, a Float64, a Text, a list, or an object whose fields are named and in order. json printed writes one as JSON text, and json read reads it back.

- **Json** (type). A JSON value (RFC 8259): null, a Bool, a Float64, a Text, a list of them or an object of named ones, in order. json printed writes one as JSON text.
- **json printed** : `(Json) -[Diverge]-> Text`. The JSON text of a Json value (RFC 8259): json printed(json object([("a", json list([json number(1), json null]))])) is {"a":[1,null]}. Text is quoted with ", \ and control characters escaped. A number has the fewest digits that read back as the same Float64: 0.1 + 0.2 is 0.30000000000000004, where show writes 0.3.
- **json spelled** : `(Json) -[Choice, Diverge]-> Text`. Every JSON text that spells a Json value (RFC 8259), the one json printed writes first: blanks between the tokens, and each character as itself or escaped. Run backwards it reads JSON. A number is spelled as show writes it first, then any way json read reads it (1.0, 1e3).
- **blank** : `() -[Choice, Diverge]-> Text`. Spaces, tabs, line ends and carriage returns between a text's tokens: "" first, then any run of them. A printer that writes it prints none, and reads any.
- **json printed indented** : `(Json, Int) -[Diverge]-> Text`. The Json value as text over lines, each item and field on a line of its own and indented step spaces a level: the same text as JavaScript's JSON.stringify(value, null, step). A step below 1 prints it on one line, as json printed.
- **json read** : `(Text) -[Diverge, Abort]-> Json`. The Json value a JSON text spells (RFC 8259), json spelled run backwards: json read("[1, true]") is json list([json number(1), json bool(true)]). Stops on text that isn't JSON.
- **json field** : `(Json, Text) -[Choice]-> Json`. The value of an object's field with this name, the first if there are several. No answer for a missing field or a value that isn't an object.
- **json as number** : `(Json) -[Choice]-> Float64`. The Float64 a json number holds; no answer for any other kind.
- **json as text** : `(Json) -[Choice]-> Text`. The Text a json text holds; no answer for any other kind.
- **json as bool** : `(Json) -[Choice]-> Bool`. The Bool a json bool holds; no answer for any other kind.
- **json as list** : `(Json) -[Choice]-> List Json`. The items a json list holds; no answer for any other kind.
- **json of** : `(a) -> Json`. The Json a value spells, by its type: a record as an object of its fields, a case with no fields as its name in a string and one with fields as {"name": {its fields}}, a list or a tuple as a list, Optional as null or the value, Float64 and Int as numbers, a Map with Text keys as an object (other keys: a list of [key, value]), a Set as a list, Bytes as Base64. json printed(json of(person)) is the JSON text. The value's type must be known where it is used and hold no function.
- **from json** : `(Json) -[Choice]-> a`. The value of the type wanted here that a Json spells, the other way from json of; no answer when the Json has another shape (a field of the wrong kind, an Int that isn't whole). A field missing from an object reads as null, so an Optional field may be left out, and fields the type doesn't have are passed over. from json(json read(text)) reads a program's records from JSON text.

## CSV

CSV text as rows of text fields (RFC 4180): csv printed writes rows, quoting a field only when it must, and csv rows reads them back.

- **csv printed** : `(List (List Text)) -> Text`. Rows of fields as CSV text (RFC 4180), a line each: a field with a comma, a quote or a line break is quoted, its quotes doubled, and a row of one empty field is "" in quotes. A row with no fields is an empty line, which reads back as one empty field, or at the end as no row.
- **csv rows** : `(Text) -[Abort]-> List (List Text)`. The rows of fields a CSV text holds (RFC 4180), the other way from csv printed: quoted fields may hold commas, doubled quotes and line breaks; lines end in LF or CRLF. Stops when the text ends inside a quoted field.
- **csv records** : `(Text) -[Abort]-> List (Map Text Text)`. The records of a CSV text whose first line names its columns, each a map from those names to the row's fields: csv records("name,age\nAda,36") is one map, name to Ada and age to 36 (Python's csv.DictReader). A short row leaves the last names out.
- **csv of records** : `(List Text, List (Map Text Text)) -> Text`. A CSV text of records, the other way from csv records: the column names as its first line, then each record's value at each name, empty where it has none (Python's csv.DictWriter).

## Dates

A Date is a day in the calendar: its year, month and day. Dates count as days from 1970-01-01 both ways, so adding days, the days between two dates and the weekday are whole-number arithmetic. Times of day and instants are their own types (below); time zones come later.

- **Date** (type). A calendar date: a year, a month 1 to 12 and a day of that month, in the Gregorian calendar extended to every year. Made by date of, which checks it.
- **date of** : `(Int, Int, Int) -[Abort]-> Date`. The calendar date of a year, a month (1 to 12) and a day of that month: date of(2026, 11, 3). Stops on a month or day the calendar hasn't, such as 30 February.
- **date year** : `(Date) -> Int`. The date's year.
- **date month** : `(Date) -> Int`. The date's month, 1 to 12.
- **date day** : `(Date) -> Int`. The date's day of its month.
- **leap year** : `(Int) -> Bool`. Whether the year has 29 February: every fourth year, but not a century unless it is a fourth century (2000 is, 1900 isn't).
- **days in month** : `(Int, Int) -> Int`. How many days a month (1 to 12) of a year has: days in month(2024, 2) is 29. A month outside 1 to 12 gives 31; date of checks its parts.
- **day number** : `(Date) -> Int`. The date counted in days from 1970-01-01, which is 0; a date before it is negative. Howard Hinnant's days_from_civil.
- **date of day number** : `(Int) -> Date`. The date a day number names, the other way from day number: date of day number(0) is 1970-01-01. Howard Hinnant's civil_from_days.
- **weekday** : `(Date) -> Int`. The date's day of the week, 1 for Monday to 7 for Sunday (ISO 8601): weekday(date of(1970, 1, 1)) is 4, a Thursday.
- **added days** : `(Date, Int) -> Date`. The date this many days later, or earlier for a negative count: added days(date of(2024, 2, 28), 1) is 2024-02-29.
- **days between** : `(Date, Date) -> Int`. How many days from the first date to the second, negative when the second is earlier.
- **date text** : `(Date) -> Text`. The date as ISO 8601 writes it, year-month-day: date text(date of(2026, 11, 3)) is "2026-11-03". A year before 0 has a - in front, and one past 9999 a + and all its digits: +12345-01-02.
- **date read** : `(Text) -[Abort]-> Date`. The date an ISO 8601 text writes, year-month-day: date read("2026-11-03") is date of(2026, 11, 3), the other way from date text. A year past 9999 reads without its + too. Stops on any other text, or a day the calendar hasn't.

## Times of day

A Time of day is an hour, a minute and a second, counted as seconds from midnight both ways. Time zones come later.

- **Time of day** (type). A time of day in whole seconds: an hour 0 to 23, a minute and a second 0 to 59, made by time of, which checks it.
- **time of** : `(Int, Int, Int) -[Abort]-> Time of day`. The time of day of an hour (0 to 23), a minute and a second (0 to 59): time of(9, 5, 0). Stops on any other.
- **time hour** : `(Time of day) -> Int`. The time's hour, 0 to 23.
- **time minute** : `(Time of day) -> Int`. The time's minute, 0 to 59.
- **time second** : `(Time of day) -> Int`. The time's second, 0 to 59.
- **seconds of day** : `(Time of day) -> Int`. The time as seconds from midnight, 0 to 86399.
- **time of seconds** : `(Int) -> Time of day`. The time of day so many seconds from midnight, wrapping round: time of seconds(90000) is 01:00:00, and a negative count goes back from midnight.
- **time text** : `(Time of day) -> Text`. The time as ISO 8601 writes it, hour:minute:second: time text(time of(9, 5, 0)) is "09:05:00".
- **time read** : `(Text) -[Abort]-> Time of day`. The time an ISO 8601 text writes, hour:minute:second in two digits each, the other way from time text. Stops on any other text.

## Embeddings

An Embedding a b is the one map from a type into a larger one that keeps + − · and <, written embedding(map: …), at most one for a pair. ters test checks its laws. EMBEDDINGS.md.

- **Embedding** (type). An embedding of a in b: a map from a into b that keeps the operations (ι(x + y) = ι(x) + ι(y), ι(x · y) = ι(x) · ι(y), ι(−x) = −ι(x), and x < y exactly when ι(x) < ι(y)), written embedding(map: …), at most one for a pair of types. ters test checks those laws. EMBEDDINGS.md.
- **int in rational** : `Embedding Int Rational` (numbers module). Int in Rational: n as the fraction n/1, the one map that keeps + − · and <.
- **int in float64** : `Embedding Int Float64`. Int in Float64: n as the Float64 nearest it, exact up to 2⁵³; + − · agree as closely as Float64 rounds.
- **rational in float64** : `Embedding Rational Float64` (numbers module). Rational in Float64: top ÷ bottom, the Float64 nearest the fraction; + − · agree as closely as Float64 rounds.
- **float64 in complex** : `Embedding Float64 Complex` (numbers module). Float64 in Complex: x as x + 0i.
- **float64 in dual** : `Embedding Float64 Dual` (numbers module). Float64 in Dual: x as the dual number x + 0ε, a constant, whose slope is 0.

## Instants and durations

An Instant is a moment, as seconds since 1970-01-01 00:00:00 UTC; a duration is a Float64 in seconds, so units check it. Dates and times of day at an instant are in UTC.

- **Instant** (type). An instant: seconds since 1970-01-01 00:00:00 UTC, leap seconds not counted, made by instant of. A duration is a Float64 in seconds.
- **instant of** : `(Float64) -> Instant`. The instant so many seconds after 1970-01-01 00:00:00 UTC (POSIX time, leap seconds not counted): instant of(0) is 1970-01-01T00:00:00Z.
- **seconds since 1970** : `(Instant) -> Float64`. The instant as seconds since 1970-01-01 00:00:00 UTC, the other way from instant of.
- **seconds** : `(a) -> a where a is a Number`. So many seconds, as a duration: a duration is a Float64 in seconds (s), so seconds(90) is minutes(1.5) and units check it isn't added to a length.
- **minutes** : `(a) -> a where a is a Number`. So many minutes as a duration, 60 s each: minutes(5) is 300 s.
- **hours** : `(a) -> a where a is a Number`. So many hours as a duration, 3600 s each: hours(2) is 7200 s.
- **days** : `(a) -> a where a is a Number`. So many days as a duration, 86400 s each. A calendar day can be longer or shorter where clocks change; this is the day of UTC.
- **later by** : `(Instant, Float64) -> Instant`. The instant a duration after this one, earlier for a negative duration: later by(start, hours(2)).
- **duration between** : `(Instant, Instant) -> Float64`. The duration from the first instant to the second, negative when the second is earlier.
- **instant at** : `(Date, Time of day) -> Instant`. The instant a date and a time of day name in UTC: instant at(date of(1970, 1, 2), time of(0, 0, 0)) is a day after instant of(0).
- **date at** : `(Instant) -> Date`. The date in UTC at an instant.
- **time at** : `(Instant) -> Time of day`. The time of day in UTC at an instant, in whole seconds (a fraction of a second is dropped).
- **instant text** : `(Instant) -> Text`. The instant as ISO 8601 writes it in UTC, whole seconds: instant text(instant of(0)) is "1970-01-01T00:00:00Z".
- **instant read** : `(Text) -[Abort]-> Instant`. The instant an ISO 8601 text writes, year-month-dayThour:minute:second then Z for UTC or an offset ±hh:mm: instant read("2026-11-04T12:30:00+03:00") is the same instant as instant read("2026-11-04T09:30:00Z"). The other way from instant text and instant text in. Stops on any other text.
- **offset text** : `(Float64) -> Text`. An offset from UTC as ISO 8601 writes it, in whole minutes: offset text(hours(3)) is "+03:00", offset text(seconds(0)) is "Z". Part of a minute is rounded down: 30 seconds is "Z", 30 seconds below 0 "-00:01".
- **instant text in** : `(Instant, Float64) -> Text`. The instant as ISO 8601 writes it where clocks are this far ahead of UTC: instant text in(instant read("2026-11-04T09:30:00Z"), hours(3)) is "2026-11-04T12:30:00+03:00". A fixed offset, not a time zone's rules.
- **instant text in zone** : `(Instant, Text) -[Choice]-> Text`. The instant as ISO 8601 writes it in a time zone by its IANA name, with that zone's offset at that instant (summer time included): instant text in zone(instant read("2026-07-01T09:30:00Z"), "Europe/London") is "2026-07-01T10:30:00+01:00". No answer for a zone the computer doesn't know. instant text in zone(i, my time zone()) is the user's own.
- **instant in zone** : `(Date, Time of day, Text) -[Choice]-> Instant`. The instant at a date and time on the clocks of a time zone by its IANA name: instant in zone(date of(2026, 7, 1), time of(10, 30, 0), "Europe/London") is the instant 09:30 UTC. Where clocks jump ahead, a time they skip lands as far after the jump (01:30 on the day London goes to summer time is 02:30 summer time); where they go back, a time shown twice is the earlier one. No answer for a zone the computer doesn't know.
- **duration text** : `(Float64) -> Text`. The duration as ISO 8601 writes it, in hours, minutes and whole seconds: duration text(minutes(90)) is "PT1H30M", a negative one "-PT45S", none "PT0S" (java.time's Duration, Temporal's sign). A part of a second is rounded down, before the sign: half a second is "PT0S", and half a second below 0 is "-PT1S".
- **duration read** : `(Text) -[Abort]-> Float64`. The duration an ISO 8601 text writes, PT then hours H, minutes M and seconds S in that order, any of them left out: duration read("PT1H30M") is minutes(90). The other way from duration text. Stops on any other text.
- **current instant** : `() -[Time]-> Instant`. The instant now, from the program's clock (Time): instant text(current instant()) is the time in UTC. In a test, simulated runs it on a clock that starts at instant of(0).
- **wait for** : `(Float64) -[Wait]-> Unit`. Waits for a duration (Wait): wait for(seconds(2)). The same as wait with the duration in milliseconds.
- **zone offset** : `(Text, Instant) -[Choice]-> Float64`. How far a time zone's clocks are ahead of UTC at an instant, in seconds, by its IANA name and the computer's zone rules: zone offset("Europe/Istanbul", i) is hours(3); zone offset("Europe/London", …) is hours(1) in summer and 0 in winter. No answer for a zone it doesn't know.

## Representations

A type can be stored as another type, written as one definition (REPRESENTATIONS.md): what a stored value means, which definitions do the type's jobs, and what each costs. The compiler picks the cheapest for the jobs a program uses; nothing changes where the values are used.

- **Representation** (type). A way to store a type t as another type r, written as one definition: representation(meaning, space, jobs), where meaning says what an r stands for and each job says which definition does one of t's jobs at r, and at what cost. The compiler picks, per program, the representation whose jobs cost least; nothing changes where the values are used. REPRESENTATIONS.md.
- **Cost** (type). What a job of a representation costs, in the size of the value: constant, logarithmic, polylogarithmic (log² n), linear, linearithmic (n log n) or quadratic.
- **job** : `(a, b, Cost) -> Job c d`. One of a representation's jobs: t's constructor or function `of`, done at r by `by`, which has of's type with r for t, at this cost.
- **as written** : `(a, Cost) -> Job b c`. One of a representation's jobs: t's constructor or function, done by its own definition, at this cost.
- **match by** : `(a, Cost) -> Job b c`. A representation's match: by(value, one function per case of t), at this cost.
- **fold by** : `(a, Cost) -> Job b c`. A representation's fold: by(value, one function per case of t, given the folded rest), at this cost.
- **match as written** : `(Cost) -> Job a b`. A representation's match, done as t's own, at this cost.
- **fold as written** : `(Cost) -> Job a b`. A representation's fold, done as t's own, at this cost.
- **fold of items** : `(Cost) -> Job a b`. A representation's fold whose cases don't read the rest (a sum, a count): done as t's own fold of what the value means, at this cost. A tree that lists its items in n folds that way instead of rebuilding each rest.
- **carried** : `(a, Cost) -> Job b c`. t's job where its first input is what a call of the definition it's in was given in some place, and its answer is given on in that place (f(rest, append(out, [b]))): done there at this cost, as an array's push at its free end.
- **store by** : `((a) -> b) -> Job a b`. store by(f): f stores a value of t as r in one go, where building it with r's constructors one at a time would cost more: a list's items as a balanced tree in n steps, or as an array.
- **equal by** : `((a, a) -> Bool) -> Job b a`. For a representation that isn't one spelling per value (a tree, whose shape depends on the order things went in): how equal sees two of its values, through their meaning.
- **show by** : `((a) -> Text) -> Job b a`. For a representation that isn't one spelling per value: how show prints one of its values, through its meaning.
- **compare by** : `((a, a) -> Order) -> Job b a`. For a representation that isn't one spelling per value: how compare orders two of its values, through their meaning.
- **head by** : `(a, b) -> Job c d`. For t's job that gives a list, a definition giving only its first item, as a list of one or nil, used where only the first item is read.
- **hides** : `(a, Int) -> Job b c`. hides(case, position): that field of t's case isn't kept as a value of t at r (a list's rest, in an array, is the items after a position), so it is made only when an arm reads it, and a fold whose arms don't read it costs only its walk.
- **in place** : `() -> Job a b`. in place(): r changes a value where t's jobs make a changed copy (a hash table's put), so it is chosen only where every value of t has one holder: nobody can see the value before the change.

## Searching: Choice

A computation with the Choice effect may have no answer, one, or several, like a search. one of picks any item, fail drops a path, and all, first, count and optional decide what to do with the answers, which ends the Choice. A function that may have no answer (value at, find, divide) has Choice too, so first(() => value at(m, k), () => 0) gives a default.

- **one of** : `(List a) -[Choice]-> a`. Any item of the list: a Choice with one answer per item. all, first or count decide what to do with them.
- **fail** : `() -[Choice]-> a`. No answer. In a search it drops this path.
- **stop with** : `(Text) -> a`. Stops the program with this reason, as an overflow does: no handler catches it. The library uses it where a pure operation is given parts that don't fit, as + on tensors of different shapes.
- **all** : `(() -[Choice, e]-> a) -[e]-> List a`. Every answer a search gives, as a list. The search's Choice ends here.
- **first** : `(() -[Choice]-> a, () -[e]-> a) -[e]-> a`. The first answer a search gives, or the default when it gives none.
- **count** : `(() -[Choice, e]-> a) -[e]-> Int`. How many answers a search gives.
- **optional** : `(() -[Choice, e]-> a) -[e]-> Optional a`. The first answer as some(answer), or none.
- **value of** : `(Optional a) -[Choice]-> a`. The value in some(value); no answer for none. optional run backwards.
- **Optional** (type). A value that may be missing: none, or some(value). The data form of Choice, for keeping an answer that may not be there.
- **with fuel** : `(Float64, () -[Diverge, e]-> a) -[Choice, e]-> a`. Runs something that might not finish, allowing it n steps; if it hasn't finished by then, there's no answer. That turns Diverge into Choice.
- **hence** : `(Bool, Bool) -> Bool`. a hence b is a and b, read as "b follows from a": the solver uses b to find answers but doesn't count it as a separate condition.
- **for some** : `((a) -[e]-> Bool) -[e]-> Verdict`. Whether some value makes the function true: yes, no, or unknown when the solver can't tell. A function of several inputs looks for all of them together. A relation says `for some(…) = yes`, and the inputs are its unknowns inside.
- **Verdict** (type). What for some answers: yes, no, or unknown when the solver can't tell.
- **left open** : `((a) -> Bool) -[Choice, Diverge]-> (Text, Optional Int)`. What a condition leaves open, for each way it can hold: as text, and how many of its unknowns can still be chosen freely (none when that isn't known exactly). space text and free directions are made of it.
- **nearest where** : `((a) -> Bool, a) -[Choice, Diverge]-> a`. The value nearest to the one given that makes the condition true. nearest in is made of it.
- **inverse** : `((a) -[e]-> b, b) -[Choice, Diverge, e]-> a`. The x that f takes to y: f run backwards, for any function value f. Several answers are a Choice, as with solve; a function that acts (prints, writes a cell) is refused when it's run.
- **conjugate** : `((a) -[Choice, Diverge, e]-> b, (b) -[Choice, Diverge, e]-> b) -> (a) -[Choice, Diverge, e]-> a`. g done in f's space: f, then g, then f run backwards (f⁻¹ ∘ g ∘ f). An edit in linear light, a turn about a point, a filter on one band of a signal.

## Spaces: what is only partly known

A space holds the values a condition lets through, without picking one: space where((x, y) => x + y = 10) is a line of pairs. Narrow it, ask whether anything is left, and take its values out as a search. Each condition is solved with the ones before it, so two lines that cross are the one point.

- **Space** (type) (spaces module). What is only partly known: the values a condition lets through, such as the pairs with x + y = 10. Make one with space where. Arithmetic and = don't work on a space: take a value out first.
- **space where** : `((a) -> Bool) -> Space a` (spaces module). The values the condition holds for: space where((x, y) => x + y = 10) is a line of pairs.
- **narrowed** : `(Space a, (a) -> Bool) -> Space a` (spaces module). The values of the space that the condition holds for too. The two are solved together: x + y = 10 narrowed by x - y = 4 is the one pair (7, 3).
- **value in** : `(Space a) -[Choice, Diverge]-> a` (spaces module). Each value in the space, as a search. A value that isn't pinned down is passed over: a line of pairs gives none until it is narrowed.
- **is empty space** : `(Space a) -> Verdict` (spaces module). Yes when nothing can be in the space, no when something is, and unknown when the solver can't tell. A line of pairs isn't empty, though none of its values is pinned down.
- **space text** : `(Space a) -[Choice, Diverge]-> Text` (spaces module). What is left of the space, one text for each separate part of it: (a, b) where a + b = 10 for a line, (7, 3) for a point. The unknowns are lettered in order.
- **free directions** : `(Space a) -[Choice, Diverge]-> Int` (spaces module). In how many directions a value can still move, for each separate part of the space: 1 for a line, 0 for a point. No answer where it isn't known exactly, which takes linear equations and nothing else.
- **nearest in** : `(Space a, a) -[Choice, Diverge]-> a` (spaces module). The value in the space nearest to the one given, a record of Float64s: what is left when a point is dragged and the conditions still hold. Exact for lines and planes (to a Float64); on a curve it is the nearest around there. A limit is kept too: with y <= 3 a point dragged past it stops at 3, and with y < 3 just before. No answer when it finds nothing in the space.

## Functions of functions

A function takes all its inputs at once, as f(a, b). curry makes one that takes them one at a time, for when that is wanted, and partially gives a function its first input ahead of the rest.

- **curry** : `((a, b) -[e]-> c) -> (a) -> (b) -[e]-> c`. f, taking its two inputs one at a time: curry(f)(a)(b) is f(a, b). Functions take all their inputs at once; this is for when one at a time is wanted.
- **uncurry** : `((a) -[e]-> (b) -[e]-> c) -> (a, b) -[e]-> c`. The other way: a function that takes a and gives back a function of b, made into one function of (a, b).
- **partially** : `((a, b) -[e]-> c, a) -> (b) -[e]-> c`. f with its first input given: partially(f, a)(b) is f(a, b). map(xs, partially(add, 1)) adds 1 to each.
- **flip** : `((a, b) -[e]-> c) -> (b, a) -[e]-> c`. f with its two inputs swapped: flip(f)(a, b) is f(b, a).

## When something goes wrong: Abort and Outcome

abort(reason) stops with a reason, and its type says so (Abort). attempt catches it as data.

- **Abort** (type). An effect: abort(reason) stops the computation with a reason. A match with an abort(reason) case catches it, and attempt keeps it as an Outcome.
- **Outcome** (type). The result of something that may have been refused: done(value) or refused(reason). The data form of Abort, for keeping it in a list or record.
- **attempt** : `(() -[Abort, e]-> a) -[e]-> Outcome a`. The action's answer as done(answer), or refused(reason) when it aborts: an Abort kept as data, so it can go in a list (Rust's Result is the influence).
- **value or abort** : `(Outcome a) -[Abort]-> a`. The value in done(value); refused(reason) aborts with the reason again. attempt run backwards.

## Effects from outside the program

Each of these puts its effect in the type of every function that uses it, so `die : () -[Random]-> Float64` says die draws random numbers. Something around it handles the effect: seeded handles Random, a page's button handles what its handler does, and what nothing handles, the world answers when the program runs.

- **Row** (type). A row of effects written as a type's argument: () -[Diverge]-> Row stands for the row Diverge where a data type takes a row of effects.
- **Random** (type). An effect: random() is a Float64 from 0 up to (not including) 1. seeded(seed, action) answers it with the same numbers every time; with nothing around it, the world's randomness answers.
- **seeded** : `(Float64, () -[Random, e]-> a) -[e]-> a`. Runs the action with its random() calls answered by a generator started from the seed: the same numbers every time for the same seed. The action's Random ends here.
- **random item** : `(List a) -[Choice, Random]-> a`. An item of the list drawn at random, each as likely: random item(["a", "b", "c"]). No answer for an empty list (Choice). seeded gives the same draws every time.
- **Time** (type). An effect: now() is the time in milliseconds since 1970. In a page, a part that reads it is drawn again every frame.
- **Wait** (type). An effect: wait(milliseconds) pauses the program. On the command line only: a page can't wait.
- **Settings** (type). An effect: my locale() is the language of the person running the program, as a Locale, for uppercase, lowercase and collated, my time zone() their time zone's IANA name ("Europe/Istanbul"), for zone offset and instant text in zone, and my sound latency() the seconds from a sample coming in to it being heard, as the platform reports them (0 where it reports none, or before a sound has played). A match with a case for each answers them (a test picks them); with nothing around it, the computer's settings answer.
- **Permissions** (type). An effect: ask permission(what) asks the person for a permission, "camera", "microphone", "location", "notifications" or "files" (the person's own files: in a browser a folder they pick, which the page's files are from then on), and answers whether it was given; one the platform doesn't know is no. A page's handler waits for the answer, as for a fetch. A match with a case answers it (a test decides); with nothing around it the platform asks, and a command line, which has no such dialog, answers yes.
- **Environment** (type). An effect: environment variable(name) is the value of the process's environment variable by that name, or none where it isn't set. A match with a case answers it (a test decides); with nothing around it the world answers, and ters run --allow leaves it out unless the list names environment. A page has none.
- **Release** (type). The marker of a handler's release case: release → body runs once when the match ends, by any exit (finished, a case that does not resume, a failure), after the handlers inside it. Its body gives Unit and may only log.
- **Log** (type). An effect: log(line) is debugging output. It can run anywhere, even inside a search; when nothing handles it the line goes to standard error (in a page, the browser's console).
- **Check** (type). An effect for tests: expect(holds, what) says what should hold. A definition that performs it is a test, and ters test runs it on its saved inputs and on small values, reporting every expect that failed with the inputs it failed on.
- **Console** (type). An effect: print, print error, read input and read line. A match with a case for each answers them (a test collects what was printed); with nothing around it, the console answers.
- **Files** (type). An effect: read file, write file, add to file, file exists, list folder, read bytes and write bytes. A match with a case for each answers them (a test gives a file of its own); with nothing around it, the file system answers.
- **Network** (type). An effect: fetch text, start fetch and send request. A match with a fetch text(url) or send request(request) case answers it; with nothing around it, the web answers.
- **print** : `(Text) -[Console]-> Unit`. Writes a line of text to the console.
- **print error** : `(Text) -[Console]-> Unit`. Writes a line to standard error.
- **read input** : `() -[Console, Abort]-> Text`. The rest of what was typed into the program (standard input), as one text.
- **read line** : `() -[Console, Abort]-> Optional Text`. The next line typed in, or none at the end.
- **read file** : `(Text) -[Files, Abort]-> Text`. The text in a file. Aborts if it can't be read.
- **write file** : `(Text, Text) -[Files, Abort]-> Unit`. Writes text to a file, replacing what was there.
- **add to file** : `(Text, Text) -[Files, Abort]-> Unit`. Adds text to the end of a file.
- **file exists** : `(Text) -[Files]-> Bool`. Whether there's a file at this path.
- **list folder** : `(Text) -[Files, Abort]-> List Text`. The names of the files in a folder.
- **file info** : `(Text) -[Files, Abort]-> File info`. A file's kind, size in bytes and modified time, as File info: file info("notes.txt").size. A link is told as a link, not as what it points at. A file that isn't there aborts with the reason, as read file does.
- **open outside** : `(Text) -[Files, Abort]-> Unit`. Hands a file or folder to the platform's own app, as a double click would: open on macOS, the shell on Windows, xdg-open on Linux, a new tab on a page. It changes nothing the program reads; a path that isn't there aborts with the reason.
- **read bytes** : `(Text) -[Files, Abort]-> Bytes`. A file's bytes as they are, with no decoding: for images, sound and binary formats. text of utf8(read bytes(path)) reads it as text. Aborts if the file can't be read.
- **write bytes** : `(Text, Bytes) -[Files, Abort]-> Unit`. Writes bytes to a file as they are, replacing what was there: write bytes("out.bin", bytes of([0, 255])). Aborts if the file can't be written.
- **offer file** : `(Text, Bytes) -[Files, Abort]-> Unit`. Hands bytes to the person as a file to keep, under a name: offer file("take.wav", bytes). On a page a download, in an app the share sheet, on the command line a file in the folder it runs in. Aborts if it can't be handed over.
- **ask for file** : `(Text) -[Files, Abort]-> Bytes`. Asks the person to choose a file and gives its bytes: ask for file("audio/*"). kinds is what may be chosen, as an input's accept: a type like "audio/*", endings like ".wav,.flac", or "" for any. On a page the browser's file picker, from a click's handler. Aborts when no file is chosen, and on the command line, where no one is there to choose.
- **fetch text** : `(Text) -[Network, Abort]-> Text`. The text at a web address. Aborts if the request fails. The same as await(start fetch(url)).
- **start fetch** : `(Text) -[Network, Abort]-> Ticket Text`. Starts fetching the text at a web address and gives a ticket for it, so together and race can wait on it beside timers and other fetches: together([() => await(start fetch(a)), () => await(start fetch(b))]). Aborts where it is awaited if the request fails. Run from the command line, evaluated or compiled, the fetch goes on in the background and the ticket is ready when the body has come, so fetches overlap; on a page it is fetched when it starts, and the ticket is ready at once.
- **send request** : `(Request) -[Network, Abort]-> Response`. Sends a Request (method, address, headers, body) and gives its Response, whatever its status: check response.status. Aborts only when it can't be sent. The same request is sent once per run, so a search that tries again doesn't send it twice.
- **supports** : `(() -> a) -> Bool`. Whether everything the function would do is answered where the program runs: std's own effects, ones the program handles, and its own effects that this platform's host file answers. The function isn't run. Each target answers it when it builds, so the branch it rules out isn't compiled (FOREIGN.md, L234).
- **Request** (type). A request over the network: request(method: "POST", url: …, headers: [tuple("content-type", "text/plain")], body: utf8 of("…")). Its body is Bytes, as HTTP sends it: utf8 of writes a text there. send request(r) sends it and gives its Response.
- **Response** (type). What came back from send request: response(status, headers, body), whatever the status (a 404 is a response, not an Abort). Its body is Bytes: text of utf8 reads a text from it.
- **File info** (type). What file info tells of a file: file facts(kind, size, modified), its File kind, its size in bytes and the Instant it was last changed.
- **File kind** (type). What a file is: a plain file, a folder, a link (the link itself, not what it points at), or special (a device, pipe or socket).

## Waiting for several things: Await

A Ticket a is something that will give an a later: a timer, or something the world started. await(ticket) waits for it. start timer(ms) starts one at the world's clock. together runs several actions side by side, each until it awaits, and whichever ticket is ready first goes on; race gives the first to finish, and within gives none if a timer is ready first. Something around it answers await: a test's handler, or the world, which waits on its clock. simulated(seed, action) answers it for a test on a clock that never really waits, the order of tickets ready at once picked by the seed.

- **Ticket** (type). Something that will give an a later: await(ticket) waits for it. A timer(milliseconds, value) gives value after that long; the world's tickets come from what it started, such as start timer; first ready is any of's.
- **Await** (type). Waiting: await(ticket) gives the ticket's value once it is ready. A handler answers it later, at most once: a test's, together's, or the world's.
- **Branch** (type). What together keeps of one action: done with its value, or parked on a ticket with how to go on.
- **ticket id** : `(Ticket a) -> Ticket Unit`. The same ticket with what it gives forgotten (a Ticket Unit), so tickets of different types can go in one list for any of.
- **any of** : `(List (Ticket Unit)) -> Ticket Int`. A ticket for whichever of these tickets is ready first: await(any of(tickets)) gives its position, from 0.
- **together** : `(List (() -[Diverge, Await, e]-> a)) -[Diverge, Await, e]-> List a`. Runs the actions side by side: each runs until it awaits a ticket, and whichever ticket is ready first goes on, until every action has its value. The values come back in the actions' order (as JavaScript's Promise.all).
- **race** : `(List (() -[Diverge, Await, e]-> a)) -[Diverge, Await, e]-> a`. Runs the actions side by side, as together does, and gives the value of the first to finish; the others are dropped where they wait (as JavaScript's Promise.race).
- **within** : `(Float64, () -[Diverge, Await, e]-> a) -[Diverge, Await, e]-> Optional a`. The action's value as some(value) if it finishes within this many milliseconds, or none if the timer is ready first; the action is then dropped where it waits.
- **simulated** : `(Float64, () -[Abort, Await, Random, Time, Wait, e]-> a) -[Abort, e]-> a`. Runs the action in a simulated world for tests: its timers, now and wait on a clock that starts at 0 and never really waits, and when several tickets are ready at the same moment, which goes on is picked with a second stream of numbers from the same seed, apart from the action's own Random (seeded by seed), so the same seed gives the same schedule every run, even after the action draws more or fewer numbers; another seed may give another, so an order that goes wrong is a seed to paste into a test (FoundationDB's deterministic simulation).
- **while waiting** : `(() -[e]-> a, a) -[e]-> a`. while waiting(action, shown) is the action's value if it has it now, else shown. In a page's view, a fetch that hasn't landed shows shown, and the view runs again with the reply when it lands; where nothing waits (a command line waits for the reply) it is the action's value.

## Cells and pages

A page is a value of type Html that main returns. Cells hold what changes; a part of the page that reads a cell is drawn again when the cell changes, and a button's handler writes cells.

- **cell** : `(a) -[Cells]-> Cell a`. A new cell holding a starting value: a value a page can change, and whose readers are redrawn when it does.
- **read** : `(Cell a) -[Cells, Diverge]-> a`. What a cell holds now. A page part that reads it is redrawn when it changes.
- **write** : `(Cell a, a) -[Update]-> Unit`. Puts a new value in a cell. Only event handlers can write.
- **formula** : `(() -[Cells, Diverge]-> a) -[Cells]-> Cell a`. A cell whose value is computed from other cells, and kept up to date when they change.
- **each** : `(Cell (List a), (a) -[Cells, Diverge]-> b) -[Cells]-> Cell (List b)`. A cell holding f of each item of a list cell, where an item that stays keeps what f gave it. After insert at, remove at, move at or an edit inside one item, only that item's row is made or dropped; nothing else runs again.
- **each in array** : `(Cell (Array a), (a) -[Cells, Diverge]-> b) -[Cells]-> Cell (Array b)`. each, over a cell holding an array: a cell of f of each item, where an item that stays keeps what f gave it.
- **each of** : `(List a, (a) -[Cells, Diverge]-> b) -[Cells]-> Cell (List b)`. each, over a list inside a cell's value as a row has it (its item's steps): after an edit of that list or inside one of its items, only that item's row is made or dropped, and the row the list is in isn't made again. Over a plain list, the list mapped once.
- **path** : `((a) -> b) -> Path a b`. A place inside a cell's value, from a field or a path of fields: path((t) ↦ t.title), or path((t) ↦ t) for the whole value. Edits and read at use it.
- **item path** : `(Path a (List b), Int) -> Path a b`. Item i of the list at a place, counting from 0: item path(path((t) ↦ t), 3) is the fourth item of a cell's list.
- **then path** : `(Path a b, Path b c) -> Path a c`. The second place inside the first: then path(item path(all, 3), path((i) ↦ i.title)) is the fourth item's title.
- **key path** : `(Path a (List b), Path b c, c) -> Path a b`. The item of the list at a place whose part at by is the key, found when the path is used: write at(todos, then path(key path(all, path((t) ↦ t.id), 7), path((t) ↦ t.done)), true) ticks the to-do with id 7 wherever it has moved. No item has the key: read at has no answer and an edit changes nothing.
- **read at** : `(Cell a, Path a b) -[Cells, Diverge, Choice]-> b`. What is at a place in a cell's value. A page part that reads it is redrawn only when that place changes, not when another item does. No answer when the place isn't there (an item past the end).
- **write at** : `(Cell a, Path a b, b) -[Update]-> Unit`. Puts a value at a place in a cell's value; only what read that place, or a place inside or around it, runs again. A place that isn't there changes nothing. Only event handlers can write.
- **insert at** : `(Cell a, Path a (List b), Int, b) -[Update]-> Unit`. Puts an item into the list at a place, before item i (at the end when i is past it).
- **remove at** : `(Cell a, Path a (List b), Int) -[Update]-> Unit`. Takes item i out of the list at a place; nothing when there's no item i.
- **move at** : `(Cell a, Path a (List b), Int, Int) -[Update]-> Unit`. Moves item `from` of the list at a place to position `to`; nothing when either isn't there.
- **changed** : `(a, Path a b, b) -> a`. The value with the part at a place changed, the rest shared: changed(m, path((m) ↦ m.pc), 7) is m with its pc 7, and changed(xs, item path(path((l) ↦ l), 2), 0) is xs with its third item 0. A place that isn't there gives the value as it was. For a cell, write at does this and wakes the place's readers.
- **item where** : `(Cell a, Path a (List b), (b) -[Cells, Diverge, e]-> Bool) -[Cells, Diverge, e]-> Path a b`. A path to the first item of the list at a place in a cell that passes the test, so one item can be written by its key: write at(board, then path(item where(board, path((b) ↦ b.cards), (c) ↦ c.id = id), path((c) ↦ c.time)), t) changes one card and wakes only its readers. The list is read now. When no item passes, the path is to no item: read at has no answer there and a write changes nothing.
- **change** : `(Cell a, (a) -[Cells, Diverge, Update, e]-> a) -[Cells, Diverge, Update, e]-> Unit`. The cell given f of what it holds: change(count, (n) ↦ n + 1) is write(count, read(count) + 1). Only event handlers can write.
- **Html** (type). A page: elements with attributes and children, text, and parts that are drawn again when what they read changes.
- **Attribute** (type). Something attached to a page element: a property (name and value), an on(event, then) handler, a sound to play when it's clicked (listen(to, play), where play is given each block of samples and the rate they come at, samples a second; listen in stereo(to, play) gives play a pair of blocks, left and right, and takes a pair back; listening while(on) beside it plays that sound while the cell `on` holds true, instead of when the element is clicked), or paint(marks) on a canvas: the marks the view gives, painted in order, again whenever a cell it read changes.
- **Event** (type). What a page's handler is given when its event comes: the field's value, the key pressed, where the pointer is (x, y: in a picture's own units inside an SVG, else pixels from the element's top-left; 0, 0 without a pointer). on("frame", …) comes once each time the browser draws, while its element is on the page, and its seconds are the time since the frame before (0 the first time and for other events): a simulation steps there, as far as that time needs. ctrl, shift, alt and meta say which of those keys are held with it (meta is Cmd on a Mac, the Windows key elsewhere), so a page tells Ctrl+F from F.
- **Input** (type). Where a sound's samples come from: the microphone, a recording at an address, or no input (a metronome, a synthesizer: its blocks come in silent, and no microphone is asked for).
- **Mark** (type). What a canvas paints, in its own units (its width and height): disk(x, y, radius, fill), rectangle(x, y, width, height, fill), segment(x, y, to x, to y, width, colour) and writing(x, y, text, size, fill), each colour a CSS colour like "#ffc85a".
- **View** (type). A named row: what a page's text, part or attribute value may do. Read cells, the clock and the web, log, and run under a step budget (Cells, Diverge, Time, Network, Log). Not print: a view runs whenever what it reads changes.
- **Handler** (type). A named row: what a page's event handler may do. Everything a view may, and write cells, print, use files, draw random numbers and abort (the page logs the reason).
- **Sound** (type). A named row: what a sound's block function may do on the audio thread. Read and write its cells, draw random numbers (seeded, so a render repeats), and run under a step budget. Nothing that waits or prints.
- **div** : `(List Html) -> Html` (html module). A div with these children. To give it attributes, wrap it: styled, classed, with.
- **span** : `(List Html) -> Html` (html module). A span element with these children: a run of text inside a line.
- **p** : `(List Html) -> Html` (html module). A p element with these children: a paragraph.
- **h1** : `(List Html) -> Html` (html module). A h1 element with these children: the biggest heading.
- **h2** : `(List Html) -> Html` (html module). A h2 element with these children: a second-level heading.
- **section** : `(List Html) -> Html` (html module). A section element with these children: a part of the page.
- **footer** : `(List Html) -> Html` (html module). A footer element with these children: the page's foot.
- **label** : `(List Html) -> Html` (html module). A label element with these children: a label for a field.
- **ul** : `(List Html) -> Html` (html module). A ul element with these children: a list with bullets, whose items are li.
- **li** : `(List Html) -> Html` (html module). A li element with these children: one item of a list.
- **strong** : `(List Html) -> Html` (html module). A strong element with these children: important text, usually bold.
- **tag** : `(Text, List Html) -> Html` (html module). An element with these children, for a tag that has no function of its own here (main, nav, table, …). Each tag a function, as in Elm's Html module (prior art).
- **words** : `(Text) -> Html` (html module). Text that doesn't change. Text that does is text(() => …), which the page runs again when what it reads changes.
- **button** : `(Text, (Event) -[Handler]-> Unit) -> Html` (html module). A button with this label that runs then when it's clicked.
- **input** : `(List Attribute) -> Html` (html module). An input field: it has attributes and no children.
- **attribute** : `(Text, Text) -> Attribute` (html module). An attribute whose value doesn't change.
- **with** : `(List Attribute, Html) -> Html` (html module). The same element with these attributes added after its own. Text and parts have no attributes, so they come back as they are.
- **styled** : `(Text, Html) -> Html` (html module). The same element with this inline style (CSS declarations, such as color: #777; margin: 0).
- **named** : `(Text, Html) -> Html` (html module). The same element with this id.
- **classed** : `(Text, Html) -> Html` (html module). The same element in this class, for a style sheet's rules to select.
- **for each** : `(Cell (List a), (a) -[Cells, Diverge]-> b, (List b) -[View]-> Html) -[Cells]-> Html` (html module). The items of a cell's list, each drawn by row and all put inside (ul, div, …). An item still there when the list changes keeps its row as it was; only new items get one. Solid's <For> (prior art).
- **rule** : `(Text, Text) -> Text` (html module). A style sheet rule: a selector and its declarations. A style sheet is a list of these, so it shows rule by rule instead of as one long text.
- **media** : `(Text, List Text) -> Text` (html module). Rules that apply only when the query holds, such as (prefers-color-scheme: dark).
- **style sheet** : `(List Text) -> Html` (html module). A style element holding these rules.
- **px** : `(a) -> Text` (html module). A length in pixels, from a Float64 or an Int.
- **joined** : `(List Text, Text) -> Text` (html module). The texts with between between each two of them.

## The same bits on every machine

sin, cos, exp, ^ and the rest are each platform's own (JavaScript's, C's, a GPU's), so two machines can differ in the last bit or two. The steady module's are written in Ters as fdlibm writes them, with only + − · / and comparisons, so every machine gives the same bits: for a lockstep game or a replay that must agree. Steady is a Float64 that uses them: sin, cos, exp and the rest written at a Steady are the steady ones, and its + − · ÷ and < are Float64's, so a program's Steady numbers agree everywhere and its other numbers keep the platform's.

- **Steady** (type) (steady module). A Float64 whose sin, cos, tan, exp, log, polar, unpolar, asin and acos have the same bits on every machine (the steady ones, fdlibm's written in Ters); + − · ÷ and < are Float64's, the same everywhere already. steady(x) makes one, .value reads its Float64. For a lockstep game or a replay: its other numbers keep the platform's functions.
- **steady sin** : `(Float64) -> Float64` (steady module). sin x with the same bits on every machine: fdlibm's, written in Ters (sin is the platform's own, within a few ulp).
- **steady cos** : `(Float64) -> Float64` (steady module). cos x with the same bits on every machine: fdlibm's, written in Ters.
- **steady tan** : `(Float64) -[Choice]-> Float64` (steady module). tan x with the same bits on every machine: fdlibm's, written in Ters. No answer where cos x is 0.
- **steady exp** : `(Float64) -[Choice]-> Float64` (steady module). e^x with the same bits on every machine: fdlibm's, written in Ters.
- **steady log** : `(Float64) -[Choice]-> Float64` (steady module). The natural log of x with the same bits on every machine: fdlibm's, written in Ters. No answer for x ≤ 0.
- **steady pow** : `(Float64, Float64) -[Choice]-> Float64` (steady module). x to the power y with the same bits on every machine: fdlibm's, written in Ters. No answer where x ^ y has none.
- **steady atan** : `(Float64) -> Float64` (steady module). The angle whose tangent is x, with the same bits on every machine: fdlibm's, written in Ters.
- **steady atan2** : `(Float64, Float64) -> Float64` (steady module). The angle of the point (x, y), from −π to π, with the same bits on every machine: fdlibm's, written in Ters.
- **steady asin** : `(Float64) -[Choice]-> Float64` (steady module). The angle whose sine is x, with the same bits on every machine: fdlibm's, written in Ters. No answer outside −1 to 1.
- **steady acos** : `(Float64) -[Choice]-> Float64` (steady module). The angle whose cosine is x, with the same bits on every machine: fdlibm's, written in Ters. No answer outside −1 to 1.

## Capitals the same on every machine

uppercase and lowercase are each host's own (its Unicode version, its locale data). The cases module's are written in Ters over the Unicode case tables, read off the host when the library is built, so a target with no host to ask (WebAssembly, C) gives what JavaScript gives: final sigma and Turkish, Azeri, Lithuanian and Greek capitals included, and grapheme clusters by UAX #29.

- **table uppercase** : `(Text, Locale) -> Text` (cases module). The text in capitals as `uppercase` gives it, written in Ters over the Unicode case tables, so a target with no host to ask (WebAssembly, C) gives the same.
- **table lowercase** : `(Text, Locale) -> Text` (cases module). The text in small letters as `lowercase` gives it (final sigma included), written in Ters over the Unicode case tables, so a target with no host to ask (WebAssembly, C) gives the same.
- **table graphemes** : `(Text) -> List Text` (cases module). The text's grapheme clusters, the characters a reader sees, as `graphemes` gives them, written in Ters over the Unicode grapheme tables (UAX #29), so a target with no host to ask (WebAssembly, C) gives the same.
- **table grapheme count** : `(Text) -> Int` (cases module). How many characters a reader sees, as `grapheme count` gives it: the length of `table graphemes`, so a target with no host to ask (WebAssembly, C) gives the same.
- **table normalized** : `(Text) -[Diverge]-> Text` (cases module). The text in Unicode Normalization Form C as `normalized` gives it, written in Ters over the Unicode normalization tables (UAX #15), so a target with no host to ask (WebAssembly, C) gives the same.
- **table collated** : `(Text, Text, Locale) -[Diverge]-> Order` (cases module). Which of two texts comes first in the locale's order, as `collate` gives it, written in Ters over the Unicode Collation Algorithm's tables, so a target with no host to ask (WebAssembly, C) gives the same: the root order, with the locale's own letters where its language has a tailoring the tables hold (Turkish, Spanish, Polish, Swedish and others; L214e5b2).
- **table collation key** : `(Text, Locale) -[Diverge]-> List Int` (cases module). A text's place in the locale's order as numbers, as `collated` gives it: one key is before another (compare) when collated puts its text first. Each level's weights one up, after a 0, as the Unicode Collation Algorithm's sort keys are. `sort collated` sorts by it where there is no host to ask.
- **table sort collated** : `(List a, (a) -[Diverge, e]-> Text, Locale) -[Diverge, e]-> List a` (cases module). The list sorted as `sort collated` does, each item's collation key worked out once and the items sorted by their keys, for a target with no host to ask (WebAssembly, C): there, each compare of `collated` worked its texts' weights out again.

## Signals

What a tuner, a looper or a pitch finder does to a block of samples. fft is Cooley and Tukey's radix-2 transform on a list of Complex (any length; a power of two is n log n), autocorrelation and cross correlation go by it, and peaks are read between samples off a parabola.

- **fft** : `(List Complex) -[Diverge]-> List Complex` (signals module). The discrete Fourier transform of a list of complex numbers: item k is Σ x_j·e^(−2πi·jk/n). Any length; a power of two takes n log n steps. Cooley and Tukey's radix-2 split (1965).
- **inverse fft** : `(List Complex) -[Diverge]-> List Complex` (signals module). The inverse of fft: inverse fft(fft(xs)) is xs again.
- **spectrum** : `(List Float64) -[Diverge]-> List Complex` (signals module). The fft of real samples: item k is how much of k cycles per length there is, as a complex number (its modulus the amount, its angle the phase).
- **hann window** : `(Int) -> List Float64` (signals module). n weights rising from 0 to 1 and back, ½ − ½cos(2πi/(n − 1)): a block multiplied by them has no edges, so its spectrum doesn't smear. Hann's window (Blackman and Tukey, 1958).
- **hann windowed** : `(List Float64) -> List Float64` (signals module). The samples multiplied by a Hann window as long as they are.
- **autocorrelation** : `(List Float64) -[Diverge]-> List Float64` (signals module). The cross correlation of the samples with themselves: high at a lag the signal repeats after, so a note's period is its first high lag past 0.
- **cross correlation** : `(List Float64, List Float64) -[Diverge]-> List Float64` (signals module). For each lag from 0 to length(a) − 1, Σ a[i + lag]·b[i]: how strongly b turns up in a that many samples late. By FFT (Wiener–Khinchin), so n log n.
- **peaks** : `(List Float64) -> List (Float64, Float64)` (signals module). Every place a value is higher than both its neighbours, as (place, height), each read between samples off the parabola through the three (quadratic interpolation).
- **parabola peak offset** : `(Float64, Float64, Float64) -> Float64` (signals module). Where the top of the parabola through three evenly spaced values is, from the middle one: 0 when the middle is the top, between −½ and ½ when it is the highest of the three.
- **power of two at least** : `(Int) -[Diverge]-> Int` (signals module). The smallest power of two that is at least n: the length an FFT is quickest at.
- **padded to** : `(List a, Int) -> List a where a is a Number` (signals module). The samples with zeros after them, to size items in all.

## Tunings

A Tuning is its first step's pitch, its steps in cents within a period, and their names: 12, 24 or 53 equal steps (53 named in commas, as Turkish theory counts them), just intonation by Rationals, or a Scala .scl file. nearest step says what a tuner reads off a pitch.

- **Tuning** (type) (tunings module). A tuning: the pitch of its first step (its tonic, in Hz, in octave 4), each step's cents above it within a period (1200 cents is an octave), and the steps' names.
- **Reading** (type) (tunings module). What a tuner reads off a pitch: the nearest step's name, place and octave, how many cents the pitch is above it (below when negative), and the pitch the step should be.
- **cents between** : `(Float64, Float64) -> Float64` (tunings module). How far high is above low in cents, 1200·log₂(high/low): 100 is an equal-tempered semitone. 0 where either isn't above 0. Ellis's cents (1885).
- **cents above** : `(Float64, Float64) -> Float64` (tunings module). The pitch that many cents above this one.
- **equal temperament** : `(Int, Float64, List Text) -> Tuning` (tunings module). The octave divided into equal steps: 12 is the piano's, 24 has quarter tones, 53 is Turkish theory's commas. Names are optional (an empty list numbers the steps).
- **twelve tone** : `(Float64) -> Tuning` (tunings module). 12-TET with C to B, tuned so A4 is the pitch given (440 is concert pitch).
- **quarter tones** : `(Float64) -> Tuning` (tunings module). 24-TET: the twelve and a quarter tone above each (C+ is 50 cents above C), A4 at the pitch given.
- **fifty three tone** : `(Float64) -> Tuning` (tunings module). 53-TET, the comma tuning of Turkish theory: steps named by the nearest natural and how many commas off (D+4 is 4 commas above D), naturals placed as Arel–Ezgi–Uzdilek place them (whole tone 9 commas, limma 4); A4 at the pitch given.
- **just intonation** : `(Text, Float64, List Rational, List Text) -> Tuning` (tunings module). Just intonation: the steps are ratios to the tonic (3/2 is a pure fifth), as Rationals.
- **scala tuning** : `(Text, Float64) -[Choice]-> Tuning` (tunings module). A tuning from a Scala .scl file (Manuel Op de Coul's format): ! comments, a description, the number of pitches, then each pitch as cents (with a point) or a ratio, the last one the period. No answer for a file that isn't one.
- **with reference** : `(Tuning, Int, Int, Float64) -> Tuning` (tunings module). The same tuning moved so that a step in an octave sounds at the pitch given: A4 = 432, say.
- **step pitch** : `(Tuning, Int, Int) -> Float64` (tunings module). The pitch of a step in an octave (C4's octave is 4).
- **nearest step** : `(Tuning, Float64) -> Reading` (tunings module). What a tuner says about a pitch heard: the nearest step, its octave, how many cents off, and the pitch it should be.

## Sound files

A Sound is its rate and each channel's samples. wav of writes one as a WAV file's bytes, 16-bit PCM or 32-bit float; sound of wav reads either back, any number of channels.

- **Sound** (type) (sounds module). A sound: how many samples a second it plays, and each channel's samples (one for mono, left and right for stereo), −1 to 1.
- **wav of** : `(Sound, Int) -[Abort]-> Bytes` (sounds module). A sound as a WAV file's bytes: 16-bit PCM, or 32-bit float when bits is 32. Channels interleaved, the rate as a whole number; 16-bit samples outside −1 to 1 are clipped. WAV is Microsoft and IBM's RIFF format (1991).
- **sound of wav** : `(Bytes) -[Choice, Diverge]-> Sound` (sounds module). The sound in a WAV file's bytes: 16-bit PCM or 32-bit float, any number of channels, chunks other than fmt and data passed over. No answer for bytes that aren't one.

## Frames

What a canvas renders (FRAMES.md): a Frame is passes, each drawing into the screen or a texture, cleared to a CSS colour, with or without a depth buffer. A draw is a mesh, its instances, a vertex function that places each corner for each instance, and a fragment function that gives the colour; both are pure, as a shader is. A pass into a texture draws it for a later pass's fragment to read with sampled. A page's canvas with a render attribute draws the frame its cell holds.

- **Mesh** (type). A mesh: its corners (each a record of Float64s, like a Vec3) and its triangles, three corner numbers each.
- **Placed** (type). A corner as a vertex function places it: its position on the screen, and what it carries to the fragment function between corners.
- **Target** (type). Where a pass draws: the screen, or a texture of a name, width and height that a later pass reads.
- **Draw** (type). One draw of a frame, made by draw: a mesh, its instances and two functions. Its type hides the instances' type, so a pass lists draws of different things.
- **Pass** (type). A pass of a frame: where it draws, the CSS colour it clears to, whether it keeps a depth buffer, and its draws; or copy(image, into), which puts an image into a texture, at the image's own size, for a later pass to sample.
- **Frame** (type). What a canvas renders, as its render attribute: passes, drawn in order.
- **Texel** (type). A colour sampled from a texture: red, green, blue and alpha, each from 0 to 1.
- **Image** (type). A picture: its width and height and its texels, row by row from the top left, as a program reads it from a file. A copy pass puts it into a texture.
- **draw** : `(Mesh a, List b, (b, a) -> Placed c d, (d) -> e) -> Draw`. draw(mesh, instances, vertex, fragment): the mesh drawn once for each instance. vertex places each corner for an instance; fragment gives the colour from what vertex carried. Both are pure, as a shader is.
- **sampled** : `(Target, a) -> Texel`. sampled(target, across): the colour at across (two numbers from 0 to 1, from the top left) of a texture an earlier pass of the frame drew.

## Points, colours and slopes

A record whose fields are all Float64s (a point, a direction, a colour) can be worked on part by part, and the vectors module is written that way.

- **map parts** : `((Float64) -> Float64, a) -> a`. A function applied to each part of a record of Float64s: map parts(f, vec(x, y)) is vec(f(x), f(y)).
- **zip parts** : `((Float64, Float64) -> Float64, a, a) -> a`. A function applied to each pair of parts of two records of the same type.
- **total** : `(a) -> Float64`. The parts of a record of Float64s added up.
- **set** : `((a) -> b, a, b) -> a`. The record with one field changed and the others kept: set((p) => p.x, point, 3). The field can be a path, like (p) => p.home.city.
- **fields mapped** : `(a, (b) -[e]-> b) -[e]-> a`. The value with each field of its case whose type is f's input given to f, the rest kept: with f : (Arg) -> Arg, fields mapped(add(r1, r2, "x"), f) is add(f(r1), f(r2), "x"). Picks the fields declared with that type, one level deep; the value's type and f's input must be known where it is used.
- **fields listed** : `(a) -> List b`. The fields of the value's case of one type, in order, as a list: fields listed(add(r1, r2, "x")) is [r1, r2] where the list is used as a List Arg. Picks the fields declared with that type, one level deep; both types must be known where it is used.
- **derivative** : `((Float64) -[e]-> Float64) -> (Float64) -[Choice, e]-> Float64`. The slope of a function of one Float64, as a function. Where a slope can't be read there's no answer (Choice).
- **gradient** : `((a) -[e]-> Float64) -> (a) -[Choice, e]-> a`. For a function of a record of Float64s (a point, a colour), the record of its slopes along each part. For a function of an Array Float64, the array of its slopes, in one pass back (reverse mode); of a Tensor Float64, a tensor of its slopes, of its shape.
- **value and gradient** : `((a) -[e]-> Float64) -> (a) -[Choice, e]-> (Float64, a)`. f(p) and gradient(f)(p) as a pair. Over an Array Float64 both come from one run forward, as training wants a loss with its slopes.
- **plus** : `(a, a) -> a where a is a Number` (vectors module). a + b: the one + works part by part on points, directions, colours, or any record whose fields are all Float64s; plus is its old name, kept for a release. This module's operations and their names follow the built-in functions of GLSL and WGSL (influence), which a shader compiles them to.
- **minus** : `(a, a) -> a where a is a Number` (vectors module). a − b: the old name of −, kept for a release. The direction from b to a.
- **times** : `(a, a) -> a where a is a Number` (vectors module). a · b: the old name of ·, kept for a release. A colour tinted by another.
- **scale** : `(Float64, a) -> a` (vectors module). Every part of v times by: a direction made longer, a colour made brighter.
- **dot** : `(a, a) -> Float64` (vectors module). The parts' products added up: how much a and b point the same way.
- **magnitude** : `(a) -> Float64` (vectors module). How long v is: √(v · v). Its square has to fit a Float64: with a part past about 1e154 it overflows, and with every part below about 1e-154 it loses digits, down to 0 under 1e-162. Checking would take twice as long.
- **distance** : `(a, a) -> Float64 where a is a Number` (vectors module). How far a is from b.
- **unit** : `(a) -[Choice]-> a` (vectors module). v scaled to length 1 (normalize on a GPU).
- **mix** : `(a, a, Float64) -> a` (vectors module). a when amount is 0, b when it is 1, and in between, part by part.
- **clamp** : `(a, Float64, Float64) -> a` (vectors module). Every part of v kept between low and high.
- **reflect** : `(a, a) -> a where a is a Number` (vectors module). A ray going this direction, bounced off a surface facing normal (normal of length 1).
