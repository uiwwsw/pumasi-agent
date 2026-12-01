def average(nums):
    """Average of the numbers; 0 for an empty list."""
    if not nums:
        return 0
    return sum(nums) / len(nums)


def percent(part, whole):
    """What percent part is of whole, rounded to one decimal place."""
    return round(part / whole * 100, 1)
