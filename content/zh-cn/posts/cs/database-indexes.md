---
lang: zh
slug: database-indexes
title: '关于索引，那些你不知道的事'
date: 2026-06-04
description: '以 PostgreSQL 和 Pokémon 表为例，拆解数据库索引的读写成本、复合索引顺序与函数失效等常见问题'
categories: ['Computer Science']
tags: ['翻译', 'Database', 'PostgreSQL']
showLicense: false
---

先从你大概已经知道的东西说起。

数据库索引很像你在课本末尾见过的索引。你想找到哪些页面讲到了磷？翻到书后面，就能看到一个按字母排序的主题列表，每个主题旁边标着引用它的页码。

```text
...
Oxygen .................. 42, 88, 103
Periodic table .......... 12–15
Phosphorus .............. 67, 91
Photosynthesis .......... 54, 72, 110
Potassium ............... 33, 78
...
```

假设我们有一张 Pokémon 数据表，长这样：

```text
id   | name       | type_1   | type_2   | generation | is_legendary | base_attack
-----+------------+----------+----------+------------+--------------+-------------
1    | Bulbasaur  | Grass    | Poison   | 1          | false        | 49
4    | Charmander | Fire     | NULL     | 1          | false        | 52
...
25   | Pikachu    | Electric | NULL     | 1          | false        | 55
...
150  | Mewtwo     | Psychic  | NULL     | 1          | true         | 110
```

没有索引时，查找 Pikachu 意味着数据库要逐行读取整张表，检查每一行的 `name` 列。只有四行时，这几乎瞬间完成。到了千万行规模，就可能出问题。这种读取叫 *全表扫描*，速度也基本符合它听起来的样子：很慢。

如果我们给 `name` 加一个索引，就会得到一个概念上有点像上面课本索引的结构：

```text
name          row
------------+-----
Bulbasaur   → 1
Charmander  → 4
Mewtwo      → 150
Pikachu     → 25
```

它是有序的，所以数据库可以对名字做二分查找，直接找到对应行，避免扫描整张表。

Postgres 底层用 B-tree 存储这种结构，但核心思路和课本索引一样：把数据排好序，让它可以被快速搜索。

那我们是不是应该给所有东西都建索引？

## 索引的成本

看到索引能让查询变快之后，给所有字段都建索引确实很诱人。不过这里有一些取舍需要考虑。**使用索引时，始终记住这一点：**

> **读取变快，写入变慢。**

有了这个崭新的索引之后，每次 `INSERT`、`UPDATE` 或 `DELETE` 都必须同时更新索引。新增一个 Pokémon 时，数据库要在排好序的 `name` 索引里找到合适位置，再把它插进去。如果表上有多个索引，这个成本还要乘以索引数量。

另外，索引是真实存在的数据结构，必须被存储。它们会占用磁盘，也会被加载进内存。一张有八个索引的表，需要在缓存里保持活跃的东西有九份，远超表本身这一份。

查询规划器也要付出成本。你执行查询时，规划器的任务是选择成本最低的执行方式。索引越多，它要权衡的选项越多，规划时间就会增长。在一些很快的查询里，规划时间甚至可能超过执行时间。

## 为什么你的索引没有用

你已经权衡了取舍，并判断某个索引适合当前任务。很好。但它没有按预期工作。你没有看到性能提升，甚至看到速度下降。

下面讲几个常见坑。

### 复合索引在意顺序

回到前面的 Pokémon 表。你可能会觉得，在 `type_1` 和 `type_2` 上建索引是个好主意。毕竟，「给我所有 Water + Flying 类型的 Pokémon」是一个完全合理的查询。

```sql
CREATE INDEX ON pokemon (type_1, type_2);
```

这个索引一定能帮助下面这些查询：

```sql
SELECT * FROM pokemon WHERE type_1 = 'Water';
SELECT * FROM pokemon WHERE type_1 = 'Water' AND type_2 = 'Flying';
```

这个查询的效果就差很多：

```sql
SELECT * FROM pokemon WHERE type_2 = 'Flying';
```

你觉得意外吗？

创建复合索引 `(type_1, type_2)` 时，你是在让数据库创建一个大致像这样的结构：

```text
Bug      → Flying   → [Butterfree, Beedrill, ...]
         → Poison   → [Venonat, Spinarak, ...]
         → Water    → [Surskit, ...]
Electric → NULL     → [Pikachu, Raichu, ...]
         → Flying   → [Zapdos, ...]
         → Steel    → [Magnemite, ...]
Fire     → NULL     → [Charmander, Vulpix, ...]
         → Flying   → [Charizard, Moltres, ...]
         → Ground   → [Numel, ...]
Grass    → Poison   → [Bulbasaur, Oddish, ...]
         → ...
Water    → NULL     → [Squirtle, Psyduck, ...]
         → Flying   → [Wingull, Pelipper, ...]
         → Ground   → [Wooper, ...]
```

**它先按 `type_1` 排序，再在每个 `type_1` 分组内部按 `type_2` 排序。**这让它非常适合查询 `type_1`，也很适合同时查询 `type_1` 和 `type_2`。但对于只查 `type_2` 的查询，它很难发挥你期待的作用。看看 Flying：它散落在 Bug、Electric、Fire 和 Water 下面，数据库没有一个单独的位置可以直接跳过去。

真正要问的问题是：常见查询会是什么？

### 函数会让索引失效

大小写不敏感搜索是我们经常顺手添加的功能。用户关心的是拿到结果，无论输入的是「Pikachu」、「pikachu」还是「PiKaChU」。于是我们可能会写出这样的查询：

```sql
SELECT * FROM pokemon WHERE lower(name) = 'pikachu';
```

换作我，我也不会多看这个查询一眼。它看起来非常正常。前面已经有了 `name` 上的索引，所以这个查询应该飞快。现实当然没有这么顺利。

原因是：**索引建在 `name` 上，而查询用的是 `lower(name)`**。

在数据库看来，这是两个完全不同的东西。你的索引是一份按 `Bulbasaur`、`Charmander`、`Squirtle`、`Pikachu` 这类值排序的列表，而不是 `bulbasaur`、`charmander`、`squirtle`、`pikachu`。所以当你要求数据库查找 `lower(name) = 'pikachu'` 的行时，它手里没有可用的有序结构，只能回退到扫描整张表，并在扫描过程中对每一行的 `name` 做小写转换。

任何包裹列的函数都会产生类似效果。只要数据库在比较式左侧看不到原始的已索引列，这个索引就会被排除在外。

还有一个真实的坑：隐式转换也算。把某个 `text` 和一个 `integer` 比较，或者把一个 `timestamp` 和字符串比较，都可能触发静默转换，效果和给列包了一层函数一样。

怎么绕开这个问题？幸运的是，**我们可以给表达式建索引。给 `lower(name)` 建索引完全合法**，上面的查询就会顺利使用它。后面还会再讲这个。

### 如何避开这些坑？

简短答案是：别猜，去测。怎么测？直接问数据库。

Postgres 自带一个叫 `EXPLAIN` 的工具，它会告诉你数据库计划如何执行某个查询。把 `EXPLAIN` 放在任意 `SELECT` 前面，它就会返回一份数据库即将做什么：

```sql
EXPLAIN SELECT * FROM pokemon WHERE name = 'Pikachu';
```

```text
Index Scan using pokemon_name_idx on pokemon
  Index Cond: (name = 'Pikachu'::text)
```

`Index Scan` 是你想看到的结果。它表示数据库正在使用你的索引。对比一下前面的有问题查询：

```sql
EXPLAIN SELECT * FROM pokemon WHERE lower(name) = 'pikachu';
```

```text
Seq Scan on pokemon
  Filter: (lower(name) = 'pikachu'::text)
```

`Seq Scan` 表示它正在读取每一行，没有用到索引。

如果你想看真实耗时，而不是规划器的估算，可以使用 `EXPLAIN ANALYZE`。它会实际运行查询，并报告发生了什么。拿一个你觉得自己已经理解的查询试一下，返回结果常常会出人意料。

## 没人告诉过你的那些索引

前面讲了基础的单列索引和它的兄弟：复合索引。它们已经覆盖了大多数场景。但还有几类索引可以上场，而且有时正好是你需要的东西。

### 函数索引

前面已经提到过这个查询：

```sql
SELECT * FROM pokemon WHERE lower(name) = 'pikachu';
```

我们已经说明，`name` 上的索引帮不上忙，因为数据库在找的是 `lower(name)` 等于某个值的行，而它没有针对 `lower(name)` 的有序结构。修复方式是给它一个：

```sql
CREATE INDEX ON pokemon (lower(name));
```

**这就是函数索引，也叫表达式索引。你索引的对象不是原始列，而是作用在列上的表达式结果。**

当然，它不局限于 `lower()`。任何确定性的表达式都可以建索引：

```sql
CREATE INDEX ON pokemon (lower(name));
CREATE INDEX ON users ((created_at::date));
CREATE INDEX ON pokemon ((base_attack * 2));
```

你可以使用任何确定且不可变的函数。

不过要小心。把函数索引当成第一选择，经常是一种设计异味。如果我们如此频繁地查询名字的小写形式，就应该问问自己：为什么没有直接把名字按小写形式存起来？我们完全可以在输入端应用 `lower`。

### 部分索引

大多数索引覆盖表里的每一行。但有时候，你查询的永远只是其中很小的一部分，给整张表建索引就是浪费。记住，索引有成本。

在 Pokémon 表里，我们有一列叫 `is_legendary`。不熟悉 Pokémon 的读者可以这样理解：截至写作时，Pokémon 大约有 1000 个物种，其中只有 80 个左右被认为是传说 Pokémon。比例低于 10%。

设想一个应用里有一个选项：「展示所有传说 Pokémon」。一开始，你可能会考虑创建这样一个复合索引：

```sql
CREATE INDEX ON pokemon (is_legendary, name);
```

它能工作，但太重了。这个索引会为每个 Pokémon 都存一条记录，而其中绝大多数都不是传说 Pokémon。我们为 1000 行支付存储和写入成本，只是为了服务只关心 80 行的查询。更进一步说，因为 `is_legendary` 是布尔值，索引结构会先分成 `False` 和 `True` 两组，前面的 `False` 组里有 920 条几乎是负担的记录，它们仍然要为表上的每次写入付出索引维护成本，而相关查询根本不关心它们。

部分索引只覆盖满足某个条件的行：

```sql
CREATE INDEX ON pokemon (name) WHERE is_legendary = true;
```

现在这个索引只有 80 条记录，而不是 1000 条。它更小，查询更快；像 `WHERE is_legendary = true` 这样的查询会很乐意使用它。不符合条件的查询（`WHERE is_legendary = false`）会回退到全表扫描，这正是你想要的结果。这类查询本来就会匹配几乎所有行，索引帮不了太多。

任何时候，只要某列里你主要查询的是某一个特定值，都可以考虑部分索引。比如你在 `users` 表里实现了软删除，并想给 `email` 列建索引：

```sql
CREATE INDEX ON users (email) WHERE deleted_at IS NULL;
```

软删除的行几乎不会被查询，但如果不过滤掉它们，它们仍然会膨胀你的索引。

### 覆盖索引

数据库使用索引找到某一行时，这只完成了一半工作。索引指向行所在的位置，随后数据库还必须去表本身取出查询需要的其他列。也就是两次访问。

其实可以只访问一次。

如果索引里已经包含查询所需的所有列，数据库就可以只凭索引回答查询，完全不用碰表。这就是 *覆盖索引*。在 `EXPLAIN` 里，你会看到它显示为 **`Index Only Scan`**。这是 `EXPLAIN` 能输出的最让人愉快的三个词。

来看一个查询：

```sql
SELECT name FROM pokemon WHERE is_legendary = true;
```

上一节的部分索引刚好完美覆盖这个查询。索引建在 `name` 上，并且过滤到传说 Pokémon；查询要的也是传说 Pokémon 的 `name`。查询需要的一切都已经在索引里，不需要再访问表。

我们也可以有意创建覆盖索引。Postgres 允许通过 `INCLUDE` 往索引里附带额外列：

```sql
CREATE INDEX ON pokemon (name) INCLUDE (base_attack);
```

这样下面这个查询就可以完全从索引中得到答案：

```sql
SELECT name, base_attack FROM pokemon WHERE name = 'Pikachu';
```

为什么不直接把 `base_attack` 放进索引列里？因为数据库会把索引列视为需要排序和搜索的对象。如果你把 `base_attack` 加进正式索引列，就等于告诉数据库先按 `name` 排序，再按 `base_attack` 排序；每次写入都要维护这份排序工作。而当你永远只按 `name` 搜索时，这份工作没有收益。`INCLUDE` 的含义是：「把这一列带上即可，无需按它排序」。

> 你可能想这样使用 `INCLUDE` 的真实理由有：
>
> 1. 它允许你包含那些数据类型没有合适索引操作符类的列。比如，你不能把 `box` 列作为 B-tree 索引的键列，但可以 `INCLUDE` 它。
> 2. 它允许你在唯一索引里加入额外列，同时不改变唯一性语义。`CREATE UNIQUE INDEX ON users (email) INCLUDE (user_id)` 只强制 `email` 唯一，同时仍然覆盖需要 `user_id` 的查询。

对初学数据库的开发者来说，索引很容易被当成事后补丁。即使是经验丰富的工程师，也常常在没怎么思考的情况下创建索引，或者干脆漏掉索引。但聪明地使用索引，会直接决定数据库性能的成败。

---

原文：[Things You Didn't Know About Indexes](https://jon.chrt.dev/2026/04/15/things-you-didnt-know-about-indexes.html)
